import { DemoMessageEchoes } from '../../src/components/DemoMessageEchoes';
import { SystemBButtons } from '../../src/theme/buttonSystem';
import { captureSessionWriter } from '../../src/services/supabase';
import { Ionicons } from '@expo/vector-icons';
import { LiveChartMessage } from '../../src/features/SavedPulseCharts';
import { chartReference } from '../../src/lib/savedPulseCharts';
import { Redirect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions, type TextInput as NativeTextInput } from 'react-native';
import { Text, TextInput } from '../../src/components/Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PinnedHeaderScreen, usePinnedHeaderChrome, type ConversationPerson } from '../../src/components/PinnedHeader';
import { ProfilePhoto } from '../../src/features/ProfilePhoto';
import { Body, Button, Notice, Screen, StateMessage } from '../../src/components/ui';
import { WorkflowMessageActions } from '../../src/components/WorkflowActions';
import { contentStartInset } from '../../src/lib/chrome';
import { connectedStaffAccess } from '../../src/lib/connectedWorkflows';
import { reactionMarkLabel } from '../../src/components/MessageReactions';
import { BubbleCornerMarks, BubbleQuote, bubbleMarksClearance } from '../../src/components/BubbleMarks';
import { messageInboxCopy, messageWords } from '../../src/lib/messageInboxCopy';
import { composerMaxHeight, conversationCountShows, conversationGroups, spokenMessage } from '../../src/lib/conversationGroups';
import { nextMarkOrder, useMessageMarks } from '../../src/lib/messageMarks';
import { namedItemCardModels, namedItemRefusal, newOperationID, sameNamedItem, sentWithItem, useConversationNamedItems, type NamedItem } from '../../src/lib/conversationNamedItems';
import { useConversationItemsApi } from '../../src/features/conversationItems/useConversationItemsApi';
import { AttachItemButton, AttachedItem, MessageItemCards, MessageItemCardsFailure } from '../../src/features/conversationItems/ConversationItemParts';
import { LazyConversationFormReader, LazyConversationItemPicker } from '../../src/features/conversationItems/LazyConversationItemSheets';
import { myWorkToday, weekEndDay } from '../../src/lib/myWorkList';
import { otherSenderKind, otherSenderName } from '../../src/lib/conversationPerson';
import { ReplyingToStrip, replyingToLabel } from '../../src/components/ReplyingToStrip';
import { useWordsSinceReply } from '../../src/lib/wordsSinceReply';
import { MessageReplies, parentMessageLabel, replyCountLabel, useMessageReplyCounts } from '../../src/components/MessageReplies';
import { messageActionRequest } from '../../../../src/features/messaging/actions.js';
import { listMessageRevisions } from '../../../../src/features/messaging/messageRevisions.js';
import { EditedControl, MessageEarlierVersions, hasEarlierVersions } from '../../src/components/MessageEarlierVersions';
import { reconcileOwnReactions } from '../../../../src/features/messaging/reactions.js';
import { haptics } from '../../src/services/haptics';
import { keyboardDismissModeFor } from '../../src/components/keyboardDismissGesture';
import type { MemberConversationThread, MemberMessage } from '../../src/models/member';
import { loadConversationThread, loadEarlierConversationMessages, markConversationRead, sendMemberMessage, sendStewardReply } from '../../src/services/supabase';
import { STEWARD_REPLY_NOT_AVAILABLE, STEWARD_REQUEST_ENDED, stewardReplyReadingRefused, stewardRequestEnded } from '../../src/lib/stewardReplyRefusal';
import { NativeArchivedMessagesPanel } from '../../src/features/NativeArchivedMessagesPanel';
import { redactMemberMessage, useNativeMessageArchive } from '../../src/features/useNativeMessageArchive';
import { conversationHistoryCopy, useConversationHistory, type ConversationHistory } from '../../src/features/useConversationHistory';
import { usePrependAnchor } from '../../src/features/prependAnchor';
import { nativeDirectAudience } from '../../src/services/stewardDirectInbox';
import { useAlertAnnouncement } from '../../src/lib/useAlertAnnouncement';
import { useAccessibilityAnnouncementQueue } from '../../src/lib/announce';
import { useRequestGeneration } from '../../src/lib/useRequestGeneration';
import { MESSAGE_NOT_CONFIRMED, sameSentWords, sentMessageArrived, type UnconfirmedSend } from '../../src/lib/unconfirmedSend';
import { reconcileThreadResult } from '../../src/lib/conversationUnread';
import { canRemoveOwnMessage, isRedactedMessage, redactionReasonOf } from '../../src/lib/messagingShared';
import { useApp } from '../../src/state/AppProvider';
import { nativeCatalogLabel, type NativeUiText } from '../../src/lib/nativeUiCopy';
import { STACKED_HEAD_TEXT_SCALE } from '../../src/lib/textScale';
import { useNativeUi } from '../../src/lib/useNativeUi';
import { noStewardCanRead, useStewardUnions } from '../../src/features/useStewardUnions';
import { messageClock, messageDay, messageMoment } from '../../src/lib/messageTimes';
import { useSessionViewerTimeZone } from '../../src/lib/useSessionViewerTimeZone';
import { withReadDeadline } from '../../src/lib/readDeadline';
import { isReadRefusal } from '../../src/lib/readRefusal';
import { useHeldScreenScope } from '../../src/lib/heldScreenScope';
import { stewardSenderLabel, stewardThreadTitle } from '../../src/lib/noticeSender';
import { useTheme } from '../../src/theme/ThemeProvider';
import { elevation } from '../../src/theme/elevation';
import { minimumTouchTarget, radii, spacing } from '../../src/theme/tokens';
import { finishStaffGuide, liveStaffGuideHat } from '../../src/features/guideLayers/staffGuidesData';

import { typeface } from '../../src/theme/typeface';
import { useStepUpText } from '../../src/lib/stepUpText';
import { useLeftWords, useSentWords } from '../../src/lib/leftWords';
import { SendWarning } from '../../src/components/SendWarning';
import { UnansweredMessages } from '../../src/components/UnansweredMessages';
import { createSendKeys, sentAfter, useUnansweredMessages } from '../../src/lib/unansweredMessages';
/** What `warningNow` holds while nothing is said about a message. */
const NO_WARNING = JSON.stringify([null, []]);
const MESSAGE_NOT_SENT = 'That message could not be sent. Your draft is still here.';
const ITEM_NOT_AVAILABLE = 'This item is no longer available to you. Remove it or retry after checking your access.';
const CONVERSATION_NOT_WRITABLE = 'You can no longer write in this conversation. Your text is kept.';
// What a lost message needs to go back into the field as it was sent. `unseen`:
// earlier messages with the same words that were saved but never shown.
type LostMessage = { text: string; action: { kind: 'reply' | 'edit'; id: string; author?: string } | null; attached: NamedItem | null; unseen: number;
  /** When the message it answers or changes was written ('' when this page did not show it). */
  targetAt: string };
// Why a message was refused after its conversation was left: the page says it on the return.
function refusedWhileAway(error: unknown, asStaff: boolean, withItem: boolean): string {
  const item = withItem ? namedItemRefusal(error) : null;
  if (item) return item === 'item' ? ITEM_NOT_AVAILABLE : CONVERSATION_NOT_WRITABLE;
  if (!withItem && asStaff && stewardReplyReadingRefused(error)) return STEWARD_REPLY_NOT_AVAILABLE;
  return stewardRequestEnded(error) ? STEWARD_REQUEST_ENDED : MESSAGE_NOT_SENT;
}

export default function ConversationScreen() {
  const route = useLocalSearchParams<{ id?: string; message?: string; post?: string }>();
  const actor = useApp();
  const { language, t } = useNativeUi();
  const sourceKey = useHeldScreenScope(actor.mode === 'booting', [actor.session?.user.id, route.id, route.message, route.post], [actor.mode, actor.organizationID, actor.dashboard?.member.chapterID, actor.authorizedRoles, actor.previewHat, actor.confirmedMembershipScope]);
  // #13576: the other person's picture and a
  // capsule with their name and role float at the top centre; Back keeps the
  // top left. The person belongs to the scope it was read for.
  const [titled, setTitled] = useState<{ scope: typeof sourceKey; person: ConversationPerson | null }>({ scope: sourceKey, person: null });
  const setPerson = useCallback((person: ConversationPerson | null) => setTitled((previous) => previous.scope === sourceKey && samePerson(previous.person, person) ? previous : { scope: sourceKey, person }), [sourceKey]);
  const person = (actor.mode === 'authenticated' || actor.mode === 'preview') && titled.scope === sourceKey ? titled.person : null;
  const { mode } = useApp();
  return (
    // historyTitle stays: while the person is not known yet (loading, not
    // available, no name) no page title is painted or reserved (#13576 r1).
    // Record #13874, area 12: System B on a conversation's buttons.
    <SystemBButtons>
      <PinnedHeaderScreen title={person?.name} screenName={t('Messages')} language={language} person={person} historyTitle
        portrait={(size) => person && typeof route.id === 'string' && route.id ? <ProfilePhoto size={size} conversationId={route.id} name={person.name} /> : null}>
        <ConversationContent key={sourceKey} onPersonChange={setPerson} />
      </PinnedHeaderScreen>
    </SystemBButtons>
  );
}

function samePerson(left: ConversationPerson | null, right: ConversationPerson | null) {
  return left === right || (left !== null && right !== null && left.name === right.name && left.role === right.role && left.initials === right.initials);
}

function ConversationContent({ onPersonChange }: { onPersonChange: (person: ConversationPerson | null) => void }) {
  const { id, message } = useLocalSearchParams<{ id: string; message?: string }>();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const pinned = usePinnedHeaderChrome();
  const { mode, session, refresh, previewHat, previewThread, sendPreviewMessage, authorizedRoles, organizationRoles, chapterRoles, organizationID, dashboard, chosenStaffRole, sampleHat, storeDemo, sharedDemoVisit, liveSampleBackend } = useApp();
  // Ledger 1662: the bots' row receipt reads each own message's identity from a
  // non-visible testID. Only builds pinned to the SAMPLE backend (the only builds
  // the bots run) carry it; store and Production builds expose no account,
  // thread or message id to accessibility services (#14152).
  const ownMessageIdentityShown = liveSampleBackend === true;
  const writer = captureSessionWriter(session);
  // App-owned words follow the saved member language; message bodies, names
  // and the conversation title are shown as written.
  const { language, locale, t, catalogLabel, regionalFormats } = useNativeUi();
  const selectedMessageID = message;
  const practiceTarget = `direct:${id}`;
  const userID = session?.user.id;
  const staffAccess = connectedStaffAccess({ mode, authorizedRoles, previewHat });
  const directAudience = nativeDirectAudience({
    previewHat: mode === 'preview' ? previewHat : null,
    sampleHat: mode === 'authenticated' ? sampleHat : null,
    chosenStaffRole: mode === 'authenticated' ? chosenStaffRole : null,
    authorizedRoles: mode === 'authenticated' ? authorizedRoles : [],
  });
  // The worn steward hat may open a member conversation with no record-link
  // message id. A cold record link still uses the existing staff check.
  const staffThreadRead = directAudience === 'steward' || (staffAccess && Boolean(selectedMessageID));
  const actorScope = JSON.stringify([userID, organizationID, dashboard?.member.chapterID, authorizedRoles, previewHat]);
  const messageOffset = useRef<number | null>(null);
  const messagesOffset = useRef(0);
  const [thread, setThread] = useState<MemberConversationThread | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // A background refresh that failed or timed out after the thread loaded:
  // the loaded thread stays and a small notice says it was not updated.
  const [refreshStale, setRefreshStale] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Times read on the reader's delivered group clock, retried with the thread.
  const { viewerZone } = useSessionViewerTimeZone(attempt);
  const formatDay = (value: string) => messageDay(value, language, viewerZone, regionalFormats) ?? t('Time unavailable');
  const formatTime = (value: string) => messageClock(value, language, viewerZone, regionalFormats) ?? t('Time unavailable');
  const formatDateTime = (value: string) => messageMoment(value, language, viewerZone, regionalFormats) ?? t('Time unavailable');
  const [draft, setDraft] = useState('');
  // #15027: a background refresh that finds the conversation hidden keeps the
  // reply typed so far readable and copyable until the person leaves.
  const draftRef = useRef('');
  draftRef.current = draft;
  // #15043: the kept text remembers the edit or reply it was for, so it never
  // comes back as a new message; `orphaned` once that message is gone.
  const [keptDraft, setKeptDraft] = useState<{ texts: readonly string[]; action: { kind: 'reply' | 'edit'; id: string; author?: string } | null; orphaned?: boolean } | null>(null);
  const [composeAction, setComposeAction] = useState<{ kind: 'reply' | 'edit'; id: string; author?: string } | null>(null);
  // Reply was just chosen: the field takes the cursor (ReplyingToStrip).
  const [replyAsked, setReplyAsked] = useState(false);
  const replyField = useRef<NativeTextInput>(null);
  const sinceReply = useWordsSinceReply();
  // Only the submitted edit can be cleared. A new action (even on the same
  // row) or typing the same words again starts a different edit.
  const draftEdits = useRequestGeneration(composeAction);
  const heldCompose = useRef(composeAction);
  heldCompose.current = composeAction;
  const [replyParent, setReplyParent] = useState<string | null>(null);
  // #12666: the one edited staff message whose
  // earlier versions are open under its bubble.
  const [versionsOpen, setVersionsOpen] = useState<string | null>(null);
  // Once the reader opens a message's earlier versions, the list stays where
  // they put it: the panel opening, loading and closing never move it, and
  // only a new latest message does, as with opened earlier history.
  const readerPlaced = useRef(false);
  // What keeps the reader's place when a panel above them changes (#12666):
  // each row's y in the message list, the open bubble row's
  // offset in its row, each panel's frame, the scroll offset, the message
  // the reader last tapped, and a removal's shift waiting for its layout.
  const rowY = useRef(new Map<string, number>());
  const stackY = useRef(new Map<string, number>());
  const panels = useRef(new Map<string, { y: number; height: number }>());
  const scrollY = useRef(0);
  const keeper = useRef<string | null>(null);
  const pendingShift = useRef(0);
  const [replyRevision, setReplyRevision] = useState(0);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  sendingRef.current = sending;
  // #15043 follow-up: the text a send in flight carries, and that text held
  // aside when a refresh hides the conversation mid-send. It is shown as kept
  // only if that send is then refused outright (so it was not saved).
  const sendingText = useRef('');
  const pendingKept = useRef<{ scope: number; text: string; action: { kind: 'reply' | 'edit'; id: string; author?: string } | null; orphaned?: true } | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmedMarks, setConfirmedMarks] = useState<{
    saved: Record<string, { value: boolean; order: number }>;
    reminded: Record<string, { value: boolean; order: number }>;
  }>({ saved: {}, reminded: {} });
  const [redactedLocally, setRedactedLocally] = useState<Record<string, { redactedAt: string; redactionReason: string }>>({});
  const [heldLocally, setHeldLocally] = useState<Record<string, number>>({});
  const holdOrder = useRef(0);
  const lastCompletedReadOrder = useRef(0);
  const messageActionBusy = useRef(false);
  const threadScrollRef = useRef<ScrollView>(null);
  const bar = useRef<View>(null);
  const warningNow = useRef('');
  const warningLaidOut = useRef(NO_WARNING);
  // The page says what became of a message that was sent in this visit.
  const atOwnSend = useRef(false);
  const scope = useRef(0);
  useLayoutEffect(() => () => { scope.current += 1; }, []);
  const releaseLost = useRef(() => {});
  const retireAuthoring = useCallback(() => {
    scope.current += 1;
    releaseLost.current();
    holdOrder.current += 1;
    lastCompletedReadOrder.current = holdOrder.current;
    heldCompose.current = null;
    setDraft(''); setComposeAction(null); setReplyParent(null); setAttached(null);
    setVersionsOpen(null); readerPlaced.current = false; keeper.current = null; pendingShift.current = 0;
    setSending(false); setSendError(null); setActionStatus(null); setActionError(null);
    setConfirmedMarks({ saved: {}, reminded: {} }); setRedactedLocally({}); setHeldLocally({}); messageActionBusy.current = false;
  }, []);
  // #15027: when a load or refresh brings the thread back,
  // the kept text returns to an empty composer and stops being shown as kept,
  // so it can never reappear later as if it were still unsent.
  // #15043: a kept edit or reply comes back with its target only
  // while that message is still in the thread; otherwise it stays readable to
  // copy and is never put back as a new message.
  useEffect(() => {
    if (!thread || keptDraft === null || keptDraft.orphaned) return;
    const action = keptDraft.action;
    // A removed (redacted) message counts as gone too (#15070).
    if (action && !thread.messages.some((row) => row.id === action.id && !row.redactedAt)) {
      setKeptDraft({ ...keptDraft, orphaned: true });
      return;
    }
    if (!draftRef.current) { setDraft(keptDraft.texts[0] ?? ''); setComposeAction(action); }
    setKeptDraft(null);
  }, [thread, keptDraft]);
  // Comes back as text a refresh kept does: with its target only while that
  // message is still in the thread (#15526).
  const typedSend = useStepUpText<{ texts: readonly string[]; action: typeof composeAction; orphaned?: boolean; attached: NamedItem | null }>(id ? `conversation:${id}` : null,
    () => (keptDraft ? { texts: keptDraft.texts, action: keptDraft.action, orphaned: keptDraft.orphaned, attached } : draft.trim() ? { texts: [draft], action: composeAction, attached } : null),
    (kept) => { setKeptDraft({ texts: kept.texts, action: kept.action, orphaned: kept.orphaned }); setAttached(kept.attached); });
  const reconcileHeldAfterRead = useCallback((
    readStartOrder: number,
    returnedIds: ReadonlySet<string>,
    completeConversation: boolean,
  ) => {
    lastCompletedReadOrder.current = Math.max(lastCompletedReadOrder.current, readStartOrder);
    setHeldLocally((current) => {
      const entries = Object.entries(current);
      if (!entries.length) return current;
      let changed = false;
      const next: Record<string, number> = {};
      for (const [messageID, heldAtOrder] of entries) {
        if (heldAtOrder < readStartOrder && (returnedIds.has(messageID) || completeConversation)) {
          changed = true;
        } else {
          next[messageID] = heldAtOrder;
        }
      }
      return changed ? next : current;
    });
  }, []);
  // A message whose answer was lost may be on the server already. What was sent,
  // and the messages known before it, tell the saved one from an older message
  // with the same words, so it is never sent twice.
  const unconfirmedSend = useRef<UnconfirmedSend | null>(null);
  // Saved messages whose follow-up read failed: not on screen yet, so a later
  // message with the same words must not take one of them for itself.
  const unseenSends = useRef<UnconfirmedSend[]>([]);
  const readVersion = useRef(0);
  // REQ-UG-NATIVE-MESSAGE-ACTIONS-20260904 (ANDROID5 findings 1 and 2,
  // 2026-09-26): the dashboard `refresh` callback takes a new identity on
  // every dashboard change, and this screen asks for one after each read
  // acknowledgement. Listing it as a dependency of the load effect made the
  // effect re-run, clear the thread and unmount every row in the ~4 s after a
  // reaction or a read; NativeMessageActions rows remounted with a fresh
  // generation, so a menu choice made in that window (save, remind, reply,
  // edit) was discarded without feedback and the "· Saved" footer reverted.
  // The latest callback is read through a ref instead, so a dashboard refresh
  // never restarts the conversation load.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  // Earlier pages stay through every refresh of the newest page; the reader
  // scope and the staff read flag are part of the key, so a role or account
  // change keeps nothing from the previous reader.
  const history = useConversationHistory({
    scopeKey: JSON.stringify([id, message, mode, userID, actorScope, staffThreadRead, chosenStaffRole ?? null, sampleHat ?? null, organizationRoles ?? null, chapterRoles ?? null]),
    thread,
    load: async (before) => {
      if (!userID || !id) throw new Error('Conversation unavailable');
      const loadScope = scope.current;
      const readStartOrder = ++holdOrder.current;
      const page = await withReadDeadline(loadEarlierConversationMessages(userID, id, before, { staff: staffThreadRead }));
      if (loadScope === scope.current) {
        reconcileHeldAfterRead(readStartOrder, new Set(page.messages.map((row) => row.id)), false);
      }
      return page;
    },
  });
  useEffect(() => {
    setHeldLocally((current) => {
      const entries = Object.entries(current);
      if (!entries.length) return current;
      const present = new Set(history.messages.map((row) => row.id));
      let changed = false;
      const next: Record<string, number> = {};
      for (const [messageID, heldAtOrder] of entries) {
        if (heldAtOrder < lastCompletedReadOrder.current && !present.has(messageID)) {
          changed = true;
        } else {
          next[messageID] = heldAtOrder;
        }
      }
      return changed ? next : current;
    });
  }, [history.messages]);
  const threadMessages = useMemo(() => history.messages
    .filter((row) => !(row.id in heldLocally))
    .map((row) => {
      const tomb = redactedLocally[row.id];
      return tomb && !row.redactedAt ? { ...row, body: '', redactedAt: tomb.redactedAt, redactionReason: tomb.redactionReason } : row;
    }), [history.messages, heldLocally, redactedLocally]);
  const newestMemberMessageID = threadMessages.filter((row) => row.senderKind === 'member').at(-1)?.id;
  // Opening earlier history keeps the message on screen in place (prependAnchor).
  const prepend = usePrependAnchor();
  const newestMessageID = useRef<string | null>(null);
  // Every programmatic scroll of this conversation goes through here, so one
  // rule decides it (#12666). The earlier-history anchor
  // always runs: it holds the message on screen in place while a page the
  // reader asked for lands. A new latest message always moves the reader to
  // the end. The linked message's position and the initial stick-to-end rule
  // stop once the reader opens a message's earlier versions (readerPlaced).
  // A keep placement moves the offset by exactly what a versions panel above
  // the reader added or took away, so what they were reading stays put.
  const placeReader = (placement: { kind: 'anchor' | 'keep'; y: number } | { kind: 'linked' } | { kind: 'end'; newestChanged: boolean }) => {
    const list = threadScrollRef.current;
    if (!list) return;
    if (placement.kind === 'anchor' || placement.kind === 'keep') {
      scrollY.current = Math.max(0, placement.y);
      list.scrollTo({ y: scrollY.current, animated: false });
      return;
    }
    if (placement.kind === 'end' && placement.newestChanged) { list.scrollToEnd({ animated: false }); return; }
    if (readerPlaced.current) return;
    if (placement.kind === 'linked') {
      // The person is at what became of their own message, not at the linked one any more.
      if (atOwnSend.current) return;
      if (messageOffset.current !== null) list.scrollTo({ y: Math.max(0, messagesOffset.current + messageOffset.current - 20), animated: false });
    } else if (!history.started) list.scrollToEnd({ animated: false });
  };
  const panelTop = (id: string) => {
    const row = rowY.current.get(id);
    const panel = panels.current.get(id);
    return row === undefined || !panel ? null : messagesOffset.current + row + (stackY.current.get(id) ?? 0) + panel.y;
  };
  // A panel above the viewport that grows or shrinks (loading to loaded or
  // failed) moves the offset by the same amount, at once.
  const panelLaidOut = (id: string, y: number, height: number) => {
    const previous = panels.current.get(id);
    panels.current.set(id, { y, height });
    // A switch closes one list and opens another in one commit. The new
    // list's first layout is that commit's layout, so the closed list's shift
    // applies here too: the content height may not change at all, and a
    // shift left waiting would move the reader at some later layout (ledger
    // 1701). Whichever of this and the content size comes first
    // applies it once.
    if (!previous && pendingShift.current && readerPlaced.current) {
      placeReader({ kind: 'keep', y: scrollY.current + pendingShift.current });
      pendingShift.current = 0;
    }
    if (!previous || !readerPlaced.current || height === previous.height) return;
    const top = panelTop(id);
    if (top !== null && top < scrollY.current) placeReader({ kind: 'keep', y: scrollY.current + height - previous.height });
  };
  // A panel that closes (a tap, a switch to another message, a reload that
  // drops its message) above the viewport or above the message the reader
  // tapped takes its height back on the next content layout. With no other
  // tapped message (the reader closed this one, or a reload dropped it) only
  // the viewport decides, so a list closing in view moves nothing.
  // Above another tapped message the whole list comes back, so that message
  // stays put. Against the viewport only the part above the scroll offset
  // does: a list across the top of the screen leaves what followed it at the
  // top of the screen (ledger 1701).
  const panelGone = (id: string) => {
    const top = panelTop(id);
    const panel = panels.current.get(id);
    panels.current.delete(id);
    stackY.current.delete(id);
    if (!panel || top === null || !readerPlaced.current) return;
    const keptRow = keeper.current === null || keeper.current === id ? undefined : rowY.current.get(keeper.current);
    const keptTop = keptRow === undefined ? Number.NEGATIVE_INFINITY : messagesOffset.current + keptRow;
    if (top < keptTop) pendingShift.current -= panel.height;
    else if (top < scrollY.current) pendingShift.current -= Math.min(panel.height, scrollY.current - top);
  };
  // Saved and reminder marks as the conversation opens.
  const marks = useMessageMarks(userID, `${userID ?? ''}:${actorScope}:${id ?? ''}`, threadMessages.filter((row) => !row.redactedAt).map((row) => row.id), mode === 'authenticated');
  const savedOrder = marks.savedOrder ?? 0;
  const remindedOrder = marks.remindedOrder ?? 0;
  useEffect(() => {
    setConfirmedMarks((current) => {
      let changed = false;
      const saved: Record<string, { value: boolean; order: number }> = {};
      for (const [messageID, entry] of Object.entries(current.saved)) {
        if (entry.order > savedOrder) saved[messageID] = entry;
        else changed = true;
      }
      const reminded: Record<string, { value: boolean; order: number }> = {};
      for (const [messageID, entry] of Object.entries(current.reminded)) {
        if (entry.order > remindedOrder) reminded[messageID] = entry;
        else changed = true;
      }
      return changed ? { saved, reminded } : current;
    });
  }, [savedOrder, remindedOrder]);
  const effectiveMarks = useMemo(() => {
    const saved = new Set(marks.saved);
    for (const [messageID, entry] of Object.entries(confirmedMarks.saved)) {
      if (entry.order > savedOrder) {
        if (entry.value) saved.add(messageID);
        else saved.delete(messageID);
      }
    }
    const reminded = new Set(marks.reminded);
    for (const [messageID, entry] of Object.entries(confirmedMarks.reminded)) {
      if (entry.order > remindedOrder) {
        if (entry.value) reminded.add(messageID);
        else reminded.delete(messageID);
      }
    }
    return { saved, reminded };
  }, [marks.saved, marks.reminded, savedOrder, remindedOrder, confirmedMarks]);
  // #12620: per-person recent window (10 for members, 25 for staff roles) and
  // Archived list at the top of the conversation, over the same two server
  // calls as the website. Shared demo choices stay in this visit only.
  const archiveScopeKey = JSON.stringify([userID ?? null, id ?? null, mode, organizationID ?? null, dashboard?.member.chapterID ?? null, authorizedRoles ?? null, chosenStaffRole ?? null, sampleHat ?? null, sharedDemoVisit?.key ?? null, thread?.readerIsStaff ?? null]);
  // #14562: Archive and Remove outcomes are spoken once, on both phones,
  // through the shared queue owned by this conversation's scope; a change of
  // person, account or conversation cancels words not yet spoken. The status
  // line below carries no live region, so TalkBack does not read it twice.
  const announceAction = useAccessibilityAnnouncementQueue(`conversation-action:${archiveScopeKey}`);
  const practiceArchive = Boolean(sharedDemoVisit || sampleHat || storeDemo);
  const practiceArchiveStore = useMemo(() => (
    sharedDemoVisit ? { states: sharedDemoVisit.archivedMessages, setState: sharedDemoVisit.setMessageArchived } : null
  ), [sharedDemoVisit]);
  const archive = useNativeMessageArchive({
    writer: mode === 'authenticated' && session ? writer : null,
    messages: threadMessages,
    marks: effectiveMarks,
    marksReady: marks.ready === true,
    scopeKey: archiveScopeKey,
    focusMessageId: selectedMessageID ?? null,
    readerPerspective: thread?.readerIsStaff ? 'steward' : 'member',
    enabled: mode === 'authenticated' && Boolean(thread),
    practiceOnly: practiceArchive,
    practiceStore: practiceArchiveStore,
  });
  const visibleMessages = archive.visible;
  // A reload or archive that hides the open message, or leaves it with nothing
  // to show (removed), closes its earlier versions instead of keeping a stale id.
  useEffect(() => {
    if (versionsOpen && !visibleMessages.some((row) => row.id === versionsOpen && hasEarlierVersions(row))) setVersionsOpen(null);
  }, [visibleMessages, versionsOpen]);
  const showEarlier = () => {
    prepend.mark(threadMessages[threadMessages.length - 1]?.id ?? null);
    history.loadEarlier();
  };
  const replyCounts = useMessageReplyCounts('private', `${userID}:${id}`, threadMessages.filter((row) => !row.redactedAt).map((row) => row.id), mode === 'authenticated');
  // #13643: a task made from a message shows as a small card
  // right after it, only for a reader whose worn role may open tasks (W13).
  // #13649: a done, past-due or closed task keeps its card, the pill saying
  // Done, Past due or Closed. #14123: a task or a saved form named in a message
  // shows the same way, for a reader who may open it. The cards re-read when
  // this screen is focused again, when a message's linked-task sheet closes and
  // when a message with an item is sent.
  const router = useRouter();
  const focused = useIsFocused();
  const items = useConversationItemsApi();
  const mayOpenTasks = items.mayOpenTasks;
  const namedItems = useConversationNamedItems({ api: items.api, scopeKey: `${items.scopeKey}:${id}`, kind: 'private', messageIDs: threadMessages.filter((row) => !row.redactedAt).map((row) => row.id), language, enabled: mode === 'authenticated', focused });
  const taskToday = myWorkToday(new Date(), viewerZone);
  const taskWeekEnd = weekEndDay(taskToday, regionalFormats?.weekStart ?? 1);
  const [formOpen, setFormOpen] = useState<string | null>(null);
  const itemCards = (messageID: string) => <MessageItemCards cards={namedItemCardModels(namedItems.cards.get(messageID), { mayOpenTasks, today: taskToday, weekEnd: taskWeekEnd, locale, t })} onOpenForm={setFormOpen} />;
  // #14123 (question 8 B): + in the message field names a task or form in the
  // message. The item and the text stay together until a send is confirmed;
  // one key per text and item keeps a send whose answer was lost to one write.
  const [attached, setAttached] = useState<NamedItem | null>(null);
  // Half-written words are here again after Back, with the message they answer
  // or change; the first read below looks whether that message still stands.
  const sentWords = useSentWords(draft);
  const unchangedEdit = composeAction?.kind === 'edit' && threadMessages.find((row) => row.id === composeAction.id)?.body === draft;
  const unsentWords = sentWords.unsent && !unchangedEdit ? { text: draft, action: composeAction } : null;
  // Words that were shown to copy and then sent do not wait any longer.
  const letGoOfSent = (sent: string) => setKeptDraft((words) => {
    if (!words) return null;
    const remaining = words.texts.filter((item) => item.trim() !== sent);
    return remaining.length ? { ...words, texts: remaining } : null;
  });
  const wordsToCopy = keptDraft
    ? (() => {
      const remaining = keptDraft.texts.filter((item) => !sentWords.wasSent(item));
      return remaining.length ? { ...keptDraft, texts: remaining } : null;
    })()
    : null;
  useLeftWords<{ draft: typeof unsentWords; kept: typeof keptDraft; attached: NamedItem | null }>(id ? `conversation:${id}` : null,
    unsentWords || wordsToCopy ? { draft: unsentWords, kept: wordsToCopy, attached } : null, (left) => {
      // Words kept while the conversation was hidden go back to the field;
      // those whose message is gone are only there to copy.
      const back = left?.draft ?? (left?.kept?.orphaned ? null : left?.kept ? { text: left.kept.texts[0] ?? '', action: left.kept.action } : null);
      setAttached(left?.attached ?? null);
      setKeptDraft(left?.kept?.orphaned ? left.kept : null);
      setDraft(back?.text ?? ''); setComposeAction(back?.action ?? null);
    });
  const [pickerOpen, setPickerOpen] = useState(false);
  // Mounted from the first +, so the sheet keeps its closing motion after that.
  const [pickerUsed, setPickerUsed] = useState(false);
  const [itemSends] = useState(() => createSendKeys(newOperationID));
  // Record 17151: a message that was never answered waits here after the conversation was left.
  const lost = useUnansweredMessages<LostMessage>({
    item: id ? `conversation:${id}` : null, field: draft, words: sentWords,
    read: mode === 'authenticated' && !loading && thread !== null && keptDraft === null && !sending, writable: thread !== null,
    arrived: (sent, others) => {
      const { action, unseen } = sent.draft;
      if (action?.kind === 'edit') return threadMessages.some((row) => row.id === action.id && !row.redactedAt && row.body.trim() === sent.body);
      const rows = threadMessages.filter((row) => !row.redactedAt && row.body.trim() === sent.body && sentAfter(row.createdAt, sent.after)
        && row.senderKind === (thread?.readerIsStaff ? 'steward' : 'member') && (row.senderKind === 'member' || row.senderID === userID)
        && (row.parentMessageID ?? null) === (action?.id ?? null));
      // A reply goes without an item. `unseen` counts plain messages only.
      return action ? rows.length > unseen : sentWithItem(rows, sent.draft.attached, namedItems,
        { rivals: others.flatMap((other) => other.draft.attached ?? []), linksTasks: true, unseen: sent.draft.attached ? 0 : unseen });
    },
    keysOf: () => itemSends,
    giveBack: (sent) => {
      setDraft(sent.draft.text); setComposeAction(sent.draft.action); setAttached(sent.draft.attached);
      setSendError(sent.refused ?? MESSAGE_NOT_CONFIRMED);
    },
    onArrived: (sent, open) => {
      // confirmArrived below settles the message sent last in this visit, and only that one.
      const held = unconfirmedSend.current;
      if (held && held.scope === scope.current && held.body === sent.body && held.parentID === (sent.draft.action?.id ?? null)) return;
      const inField = sameNamedItem(attached, sent.draft.attached);
      // The same words with another item since then are a message of their own,
      // and that one may still be without an answer.
      if (!inField && open.some((other) => sameNamedItem(attached, other.draft.attached))) return;
      itemSends.clear(); sentWords.forget(); setSendError(null);
      if (!inField) return;
      setDraft(''); setComposeAction(null); setAttached(null);
      announceAction(t('Message sent.'));
    },
    gone: (sent) => {
      const { action, targetAt } = sent.draft;
      // No message at all means that this page may not show them, not that one was removed.
      if (!action || !thread || !threadMessages.length) return null;
      const target = threadMessages.find((row) => row.id === action.id);
      // One that is older than the newest page may still be there. A linked
      // message can stand before that page with others unread in between.
      const read = thread.earlierCursor?.createdAt;
      if (target ? !target.redactedAt : history.hasEarlier && !(targetAt && read && Date.parse(targetAt) > Date.parse(read))) return null;
      return action.kind === 'edit'
        ? 'We couldn’t confirm that your change was saved, and the message you were editing is no longer here. You can copy it from here:'
        : 'We couldn’t confirm that your reply was sent, and the message you were answering is no longer here. You can copy it from here:';
    },
    onGone: () => { sentWords.forget(); setDraft(''); setComposeAction(null); setSendError(null); },
  });
  releaseLost.current = lost.release;
  // The conversation's own re-read, run at once when a message action is not
  // confirmed: a refusal can mean access is gone (the old reaction path did this).
  const reloadNow = useRef<(() => void) | null>(null);
  useEffect(() => {
    scope.current += 1;
    return () => { scope.current += 1; };
    // The held route key owns draft, reply/edit choice and pending work. A
    // workspace check hides them; only a real scope change retires the owner.
  }, []);

  // #11607: the general steward thread's fixed title in the language on screen.
  const shownTitle = thread ? stewardThreadTitle(thread.conversation.title, thread.readerIsStaff === true, t) : null;
  // A member writes to their steward; a steward reads a member's thread.
  const personRole = thread ? (thread.readerIsStaff ? t('Worker') : t('Committee')) : null;
  // Tooling ledger 1444: the person at the top is the other side, named from
  // their own newest message (the stored title and initials are one set for
  // both readers); before they have written, the stored ones stay.
  const otherKind = otherSenderKind(thread?.readerIsStaff === true);
  const otherName = thread ? otherSenderName(threadMessages, otherKind) : null;
  const otherLabel = otherName ? stewardSenderLabel(otherName, otherKind, t) : null;
  const personName = otherLabel ?? shownTitle;
  const personInitials = otherLabel ? initialsFor(otherLabel) : (thread?.conversation.initials || (shownTitle ? initialsFor(shownTitle) : null));
  useEffect(() => {
    onPersonChange(mode === 'authenticated' && !loading && personName ? { name: personName, role: personRole, initials: personInitials || initialsFor(personName) } : null);
    return () => onPersonChange(null);
  }, [loading, mode, onPersonChange, personName, personRole, personInitials]);

  // A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129:
  // why a message did not go is spoken on both platforms (each send clears
  // it first). The line's live region was mounted with its words, which
  // Android drops, so TalkBack heard nothing (#10918).
  const threadUnion = useMemo(() => (thread && !thread.readerIsStaff ? [thread.conversation] : []), [thread]);
  const stewardUnions = useStewardUnions(threadUnion);
  const unionNote = threadUnion[0] ? stewardUnions.note(threadUnion[0]) : null;
  const unionBefore = threadUnion[0] ? stewardUnions.before(threadUnion[0]) : null;
  useAlertAnnouncement(sendError ? nativeCatalogLabel(language, sendError) : null);
  useAlertAnnouncement(actionError);

  useEffect(() => {
    let active = true;
    setThread(null);
    setLoading(true);
    setLoadError(null);
    setRefreshStale(false);
    if (!id) {
      setLoading(false);
      return () => { active = false; };
    }
    if (mode === 'preview') {
      setThread(previewThread(id));
      setLoading(false);
      return () => { active = false; };
    }
    if (mode === 'booting') return () => { active = false; };
    if (mode !== 'authenticated' || !userID) {
      return () => { active = false; };
    }
    // #15027: the typed reply outlives the thread a refresh clears.
    // #15043: a draft whose send is in flight is not kept,
    // so a message the server then delivers is never offered to send again.
    const keepDraft = (orphaned?: true) => {
      const text = draftRef.current;
      if (!text.trim()) return;
      // Text typed after the send started is not the text being sent: keep it.
      if (sendingRef.current && text === sendingText.current) {
        pendingKept.current = { scope: scope.current, text, action: heldCompose.current, orphaned };
        return;
      }
      const kept = { texts: [text], action: heldCompose.current, orphaned };
      // One place to copy from: later words join the list so sending one releases just that one (#16277).
      setKeptDraft((earlier) => (earlier?.orphaned
        ? { ...earlier, texts: earlier.texts.some((item) => item.trim() === text.trim()) ? earlier.texts : [...earlier.texts, text] }
        : kept));
    };
    const initialVersion = ++readVersion.current;
    const initialReadOrder = ++holdOrder.current;
    void withReadDeadline(loadConversationThread(userID, id, { messageID: message, staff: staffThreadRead })).then(async (nextThread) => {
      if (!active || initialVersion !== readVersion.current) return;
      // The conversation may still be readable after the particular message
      // being edited/replied to was removed. Reuse its exact-source loader so
      // an older target is checked too, even outside the newest message page.
      const choice = heldCompose.current;
      if (nextThread && choice) {
        // Only an answer says that the message is gone: when this second read
        // fails in passing, the conversation that was read still shows.
        const source = choice.id === message ? nextThread : await withReadDeadline(loadConversationThread(userID, id, { messageID: choice.id, staff: staffThreadRead }))
          .catch((error: unknown) => { if (isReadRefusal(error)) throw error; return undefined; });
        if (!active || initialVersion !== readVersion.current) return;
        if (source !== undefined && !source?.messages.some((row) => row.id === choice.id && !row.redactedAt) && heldCompose.current?.id === choice.id) {
          // The words stay to copy; they are never put back as a new message.
          keepDraft(true);
          retireAuthoring();
        }
      }
      if (nextThread) {
        reconcileHeldAfterRead(initialReadOrder, new Set(nextThread.messages.map((row) => row.id)), !nextThread.earlierCursor);
      }
      setThread(nextThread);
      if (!nextThread) { keepDraft(); retireAuthoring(); }
      // A read acknowledgement is a write; it must not hold the loaded thread
      // behind the spinner or be automatically retried by the read deadline.
      setLoading(false);
      if (nextThread?.conversation.unreadCount && !nextThread.readerIsStaff) {
        await markConversationRead(writer, userID, id);
        if (active && initialVersion === readVersion.current) {
          setThread({ ...nextThread, conversation: { ...nextThread.conversation, unreadCount: 0 } });
          void refreshRef.current();
        }
      }
    }).catch((error: unknown) => {
      if (active && initialVersion === readVersion.current) {
        setLoadError('This conversation could not be loaded securely. Your access has not been assumed.');
        if (isReadRefusal(error)) { keepDraft(); retireAuthoring(); }
      }
    }).finally(() => {
      if (active) setLoading(false);
    });
    const reconcile = () => {
      if (AppState.currentState !== 'active') return;
      const version = ++readVersion.current;
      const reconcileReadOrder = ++holdOrder.current;
      void withReadDeadline(loadConversationThread(userID, id, { messageID: message, staff: staffThreadRead })).then(async (next) => {
        if (!active || version !== readVersion.current) return;
        // A refusal (the conversation was removed or access changed) still
        // clears the thread; any answer clears an earlier refresh failure.
        setRefreshStale(false);
        if (reconcileThreadResult(next) === 'clear' || !next) { keepDraft(); retireAuthoring(); setThread(null); return; }
        setLoadError(null);
        reconcileHeldAfterRead(reconcileReadOrder, new Set(next.messages.map((row) => row.id)), !next.earlierCursor);
        setThread(next);
        // The committee replied while this thread was already open: the worker
        // is reading it, so acknowledge the read exactly like the initial-load
        // branch. Without this the view keeps a positive unread_count, the
        // conversation poll merges it, and the Messages badge marks a message
        // unread while it is visibly on screen until the worker leaves and
        // re-enters the thread.
        if (next.conversation.unreadCount && !next.readerIsStaff) {
          // A failed acknowledgement must not hide a thread that loaded fine;
          // keep `next` on screen and let the next reconcile retry the read.
          try {
            await markConversationRead(writer, userID, id);
          } catch {
            return;
          }
          if (active && version === readVersion.current) {
            setThread({ ...next, conversation: { ...next.conversation, unreadCount: 0 } });
            void refreshRef.current();
          }
        }
      }).catch((error: unknown) => {
        // BUG-UG-NATIVE-CONVERSATION-REFRESH-FAILURE-HIDES-LOADED-MESSAGES-20261115
        // (#8769): a failed or timed-out background read keeps the loaded
        // thread with a not-updated notice; only a failed first load shows the
        // unavailable state (set by the initial read). A server refusal (a
        // permission error or a refused session) still clears the thread.
        if (!active || version !== readVersion.current) return;
        if (isReadRefusal(error)) {
          keepDraft();
          retireAuthoring();
          setRefreshStale(false);
          setThread(null);
          setLoadError('This conversation could not be loaded securely. Your access has not been assumed.');
        } else setRefreshStale(true);
      });
    };
    reloadNow.current = reconcile;
    const timer = setInterval(reconcile, 30000);
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') reconcile(); });
    return () => { active = false; reloadNow.current = null; clearInterval(timer); subscription.remove(); };
    // `refresh` is deliberately not a dependency (see refreshRef above).
  }, [attempt, id, message, mode, previewThread, userID, staffThreadRead, actorScope, retireAuthoring, reconcileHeldAfterRead]);

  // #15782: words sent on their own keep one key until they are confirmed.
  const wordsIntent = (body: string) => JSON.stringify([id, body]);
  // #16468: and so does a reply to one message.
  const replyIntent = (parentID: string, body: string) => JSON.stringify([id, 'reply', parentID, body]);
  // The person ended this message: the same words written again are a new one.
  // Not while a send is on its way, whose answer may still be lost, and not when
  // the screen itself puts the words aside: they come back as the same message.
  const endSends = () => { if (!sending) itemSends.clear(); };
  const dismissKept = () => { for (const words of keptDraft?.texts ?? []) itemSends.settle(wordsIntent(words.trim())); setKeptDraft(null); };
  // A later read that brings the unconfirmed message settles it by itself.
  const confirmArrived = useEffectEvent((rows: readonly MemberMessage[]) => {
    unseenSends.current = unseenSends.current.filter((sent) => sent.scope === scope.current && !sentMessageArrived(sent, scope.current, rows));
    const held = unconfirmedSend.current;
    if (!held || !sentMessageArrived(held, scope.current, rows)) return;
    unconfirmedSend.current = null;
    itemSends.settle(held.parentID === null ? wordsIntent(held.body) : replyIntent(held.parentID, held.body));
    if (draftRef.current.trim() === held.body) { itemSends.clear(); setDraft(''); setComposeAction(null); }
    const retired = sentWords.forget();
    setKeptDraft((words) => {
      if (!words) return null;
      const remaining = words.texts.filter((item) => {
        const clean = item.trim();
        return clean !== held.body && !retired.has(clean);
      });
      return remaining.length ? { ...words, texts: remaining } : null;
    });
    setSendError(null);
    announceAction(t('Message sent.'));
  });
  useEffect(() => { if (thread) confirmArrived(thread.messages); }, [thread]);

  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;

  function sendPractice() {
    lost.own.current = 'pressed';
    if (!sharedDemoVisit || mode !== 'authenticated' || loading) return;
    const cleanDraft = draft.trim();
    if (!cleanDraft) {
      setSendError('Write a message before sending.');
      return;
    }
    if (!thread || !id || sending) return;
    sharedDemoVisit.writeMessage(practiceTarget, cleanDraft);
    setDraft(''); setComposeAction(null); setSendError(null);
  }

  async function send() {
    lost.own.current = 'pressed';
    if ((mode !== 'authenticated' && mode !== 'preview') || loading) return;
    const cleanDraft = draft.trim();
    if (!cleanDraft) {
      setSendError('Write a message before sending.');
      return;
    }
    if (!thread || !id || sending) return;
    const currentScope = scope.current;
    sendingText.current = draft;
    const submitted = draftEdits.capture();
    // Known before this send, so a read after it can tell the new message apart.
    const sent: UnconfirmedSend = {
      scope: currentScope, body: cleanDraft, senderKind: thread.readerIsStaff ? 'steward' : 'member', senderID: userID ?? null,
      parentID: composeAction?.id ?? null, known: new Set(history.messages.map((row) => row.id)), unseen: 0,
    };
    sent.unseen = unseenSends.current.filter((other) => sameSentWords(other, sent)).length;
    // It looks at the words only. When the same words went with an item too, the
    // cards say which of the two was stored (`lost`).
    const attempt = attached || composeAction?.kind === 'edit'
      || (!composeAction && lost.went((other) => other.body === cleanDraft && other.draft.attached !== null)) ? null : sent;
    const earlier = unconfirmedSend.current;
    // The thread read again: true when it holds the message, false when it does not, null when it could not be read.
    // The message is held first, so another read that shows it meanwhile settles it too; this one then agrees.
    const arrived = async (held: UnconfirmedSend): Promise<boolean | null> => {
      unconfirmedSend.current = held;
      const settled = () => currentScope === scope.current && unconfirmedSend.current !== held;
      if (!userID) return null;
      const version = ++readVersion.current;
      try {
        const next = await withReadDeadline(loadConversationThread(userID, id, { messageID: message, staff: staffThreadRead }));
        if (settled()) return true;
        if (!next || currentScope !== scope.current || version !== readVersion.current) return null;
        // The effect above settles the field once the thread that holds it shows.
        setThread(next);
        setRefreshStale(false);
        return sentMessageArrived(held, currentScope, next.messages);
      } catch { return settled() ? true : null; }
    };
    const dispatch = <R,>(intent: string, key: string | null, work: () => Promise<R>) => lost.during(
      { body: cleanDraft, intent, key, after: history.messages.at(-1)?.createdAt ?? '', draft: { text: draft, action: composeAction, attached, unseen: sent.unseen,
        targetAt: threadMessages.find((row) => row.id === composeAction?.id)?.createdAt ?? '' } },
      () => sentWords.during(cleanDraft, () => typedSend((typed) => typed.texts.length === 1 && typed.texts[0]!.trim() === cleanDraft, work)),
      undefined, (error) => refusedWhileAway(error, thread.readerIsStaff === true, Boolean(attached)));
    setSending(true);
    setSendError(null);
    try {
      if (mode === 'preview') {
        setThread(sendPreviewMessage(id, cleanDraft));
      } else if (userID) {
        // Sending the same words again after a lost answer: look first.
        if (attempt && earlier && sameSentWords(earlier, attempt)) {
          const found = await arrived(earlier);
          if (currentScope !== scope.current) return;
          if (found) { void haptics.success(); return; }
          if (found === null) { setSendError(MESSAGE_NOT_CONFIRMED); void haptics.warning(); return; }
        }
        unconfirmedSend.current = null;
        if (composeAction) {
          // An edit has no key: the same words stored again change nothing.
          const intent = composeAction.kind === 'reply' ? replyIntent(composeAction.id, cleanDraft) : JSON.stringify([id, 'edit', composeAction.id, cleanDraft]);
          const key = composeAction.kind === 'reply' ? lost.keyFor(itemSends, intent) : null;
          const row = await dispatch(intent, key, async () => messageActionRequest(await writer.client(), 'private', composeAction.id, composeAction.kind, cleanDraft, key ?? undefined)) as {
            id: string; conversation_id: string; sender_kind: 'member' | 'steward'; sender_name: string;
            body: string; edited_at: string | null; created_at: string; read_at: string | null; parent_message_id: string | null;
          };
          itemSends.clear();
          if (currentScope !== scope.current) return;
          const version = ++readVersion.current;
          setThread((current) => {
            if (!current) return current;
            if (composeAction.kind === 'edit') return { ...current, messages: current.messages.map((message) => message.id === row.id ? { ...message, body: row.body, editedAt: row.edited_at } : message) };
            return { ...current, messages: [...current.messages, { id: row.id, conversationID: row.conversation_id, senderKind: row.sender_kind, senderName: row.sender_name, body: row.body, createdAt: row.created_at, readAt: row.read_at, parentMessageID: row.parent_message_id }] };
          });
          letGoOfSent(cleanDraft);
          if (submitted.isCurrent()) { setDraft(''); setComposeAction(null); }
          setReplyRevision((value) => value + 1);
          void haptics.success();
          try {
            const next = await loadConversationThread(userID, id, { messageID: message, staff: staffThreadRead });
            if (currentScope === scope.current && version === readVersion.current) { setThread(next); setRefreshStale(false); }
          } catch { if (currentScope === scope.current) setSendError('Message saved. Refresh is unavailable.'); }
          return;
        }
        if (attached && items.api && items.canShare) {
          const intent = JSON.stringify([id, cleanDraft, attached.kind, attached.id]);
          const itemsApi = items.api;
          const key = lost.keyFor(itemSends, intent);
          await dispatch(intent, key, () => itemsApi.send({ kind: 'private', conversationID: id, body: cleanDraft, item: attached, operationID: key }));
          itemSends.clear();
          if (currentScope !== scope.current) return;
          setAttached(null);
          namedItems.reload();
        } else {
          const intent = wordsIntent(cleanDraft);
          const key = lost.keyFor(itemSends, intent);
          await dispatch(intent, key, () => (thread.readerIsStaff ? sendStewardReply : sendMemberMessage)(writer, id, cleanDraft, key));
        }
        // Sent: a key kept for other words this draft held would swallow the
        // same words written later as a new message.
        itemSends.clear();
        if (currentScope !== scope.current) return;
        letGoOfSent(cleanDraft);
        if (submitted.isCurrent()) setDraft('');
        void haptics.success();
        // REQ-UG-ONBOARDING-GUIDE-ENGINE-PORT-STEP4-20261029: a staff
        // hat's sent message finishes its Messages feature guide.
        if (staffAccess) void finishStaffGuide(writer, liveStaffGuideHat({ mode, chosenStaffRole, authorizedRoles }), 'messages');
        const version = ++readVersion.current;
        try {
          const nextThread = await loadConversationThread(userID, id, { messageID: message, staff: staffThreadRead });
          if (currentScope !== scope.current || version !== readVersion.current) return;
          if (!nextThread) throw new Error('Conversation unavailable');
          setThread(nextThread);
          setRefreshStale(false);
        } catch {
          if (currentScope === scope.current) {
            if (!attached) unseenSends.current.push(sent);
            setSendError('Message saved. Refresh is unavailable.');
          }
        }
        if (currentScope !== scope.current) return;
        await refresh();
      }
    } catch (error: unknown) {
      const held = pendingKept.current;
      if (currentScope !== scope.current && held && held.scope === currentScope) {
        // A refresh hid the conversation while this send was in flight. Only
        // an outright refusal proves it was not saved, so only then is its
        // text kept; an unconfirmed one may have been saved (#15043).
        pendingKept.current = null;
        if (isReadRefusal(error) || stewardReplyReadingRefused(error) || stewardRequestEnded(error) || (attached && namedItemRefusal(error) !== null)) {
          setKeptDraft((earlier) => (earlier?.orphaned
            ? { ...earlier, texts: earlier.texts.some((item) => item.trim() === held.text.trim()) ? earlier.texts : [...earlier.texts, held.text] }
            : { texts: [held.text], action: held.action, orphaned: held.orphaned }));
        }
      }
      if (currentScope === scope.current) {
        // #14123: a refused item or conversation says which, and the text and
        // item stay; anything else is unconfirmed and offers Retry.
        const refused = attached ? namedItemRefusal(error) : null;
        // #14837, #14920: when the server names the steward-reading rule
        // (assigned-only unless the chapter's Admin opens it), say so, with who
        // can open it; the reply stays in the composer. Any other refusal
        // keeps the unconfirmed message and its Retry.
        if (!attached && thread?.readerIsStaff && stewardReplyReadingRefused(error)) {
          // The thread is no longer readable: its history leaves the screen, the reply stays (#14920).
          setThread((current) => current ? { ...current, messages: [], earlierCursor: null } : current);
          setSendError(STEWARD_REPLY_NOT_AVAILABLE);
          void haptics.warning();
          return;
        }
        // #16003: refused outright, and the conversation stays readable.
        if (stewardRequestEnded(error)) { setSendError(STEWARD_REQUEST_ENDED); void haptics.warning(); return; }
        // #15989: nobody in this conversation's union could read it. The server
        // stored nothing, so it is not "not confirmed".
        const unread = noStewardCanRead(error) && threadUnion[0] ? stewardUnions.refused(threadUnion[0]) : null;
        if (unread) { setSendError(unread); void haptics.warning(); return; }
        if (attempt && !isReadRefusal(error)) {
          const found = await arrived(attempt);
          if (currentScope !== scope.current) return;
          if (found) { void haptics.success(); return; }
        }
        // A refused second try says nothing about the first one, which may stand in the chat without its card.
        const first = attached && lost.before(JSON.stringify([id, cleanDraft, attached.kind, attached.id]));
        setSendError(refused === 'item' && !first ? ITEM_NOT_AVAILABLE
          : refused === 'conversation' ? CONVERSATION_NOT_WRITABLE
            : MESSAGE_NOT_CONFIRMED);
        void haptics.warning();
      }
    } finally {
      if (currentScope === scope.current) setSending(false);
    }
  }

  async function archiveMessage(messageID: string) {
    if (messageActionBusy.current || !archive.canArchive) return;
    const currentScope = scope.current;
    const activeWriter = writer;
    messageActionBusy.current = true;
    setActionError(null);
    setActionStatus(null);
    try {
      const outcome = await archive.archive(messageID);
      if (outcome.stale || currentScope !== scope.current) return;
      if (!practiceArchive && !(await activeWriter.isCurrent())) return;
      if (currentScope !== scope.current) return;
      void haptics.success();
      const archivedNotice = t('Message archived for you. Bring it back from Archived at the top of this conversation.');
      setActionStatus(archivedNotice);
      announceAction(archivedNotice);
    } catch (error: unknown) {
      const proof = practiceArchive ? 'current' : await activeWriter.check();
      if (currentScope !== scope.current || proof === 'changed') return;
      const code = error && typeof error === 'object' && 'code' in error ? (error as { code?: unknown }).code : null;
      setActionError(code === '42501'
        ? t('Only workers can archive messages.')
        : t('The message was not archived. Try again.'));
      void haptics.warning();
      if (code === '42501') reloadNow.current?.();
    } finally {
      if (currentScope === scope.current) messageActionBusy.current = false;
    }
  }

  function canRemoveMessage(row: MemberMessage): boolean {
    if (mode !== 'authenticated' || !thread || thread.readerIsStaff) return false;
    return canRemoveOwnMessage({
      sourceKind: 'private',
      api: { redactMessage: true },
      message: {
        sender_kind: row.senderKind,
        redacted_at: row.redactedAt ?? null,
        user_id: thread.conversation.ownerUserId ?? userID ?? null,
      },
      actorId: userID ?? null,
    });
  }

  async function confirmRemoveOwnMessage(
    targetMessage: MemberMessage,
    alertScope: number,
    alertWriter: typeof writer,
  ) {
    if (messageActionBusy.current || alertScope !== scope.current || !thread || !id || !userID) return;
    if (practiceArchive) {
      const notice = t('Practice only. The message is still in this conversation.');
      setActionError(null);
      setActionStatus(notice);
      announceAction(notice);
      return;
    }
    messageActionBusy.current = true;
    setActionError(null);
    setActionStatus(null);
    try {
      if (!(await alertWriter.isCurrent()) || alertScope !== scope.current) return;
      const result = await redactMemberMessage(alertWriter, targetMessage.id);
      const owned = await alertWriter.isCurrent();
      if (!owned || alertScope !== scope.current) return;
      const version = ++readVersion.current;
      if (result.held) {
        const heldAtOrder = ++holdOrder.current;
        setHeldLocally((current) => ({ ...current, [targetMessage.id]: heldAtOrder }));
        setThread((current) => (current
          ? { ...current, messages: current.messages.filter((row) => row.id !== targetMessage.id) }
          : current));
      } else {
        const redactedAt = result.message.redactedAt ?? new Date().toISOString();
        const redactionReason = result.message.redactionReason ?? result.reasonCode ?? 'sender_removed';
        setRedactedLocally((current) => ({ ...current, [targetMessage.id]: { redactedAt, redactionReason } }));
        setThread((current) => {
          if (!current) return current;
          return {
            ...current,
            messages: current.messages.map((row) => (row.id === targetMessage.id
              ? { ...row, body: '', redactedAt, redactionReason }
              : row)),
          };
        });
      }
      if (heldCompose.current?.id === targetMessage.id) {
        heldCompose.current = null;
        // A lost message that stood there is to copy from now on.
        releaseLost.current(); sentWords.forget();
        setComposeAction(null);
        setDraft(''); setSendError(null);
      }
      void haptics.success();
      const removedNotice = t('Message removed. Other devices update when they reconnect.');
      setActionStatus(removedNotice);
      announceAction(removedNotice);
      try {
        const reloadOrder = ++holdOrder.current;
        const nextThread = await withReadDeadline(loadConversationThread(userID, id, { messageID: message, staff: staffThreadRead }));
        if (alertScope === scope.current && version === readVersion.current && nextThread) {
          reconcileHeldAfterRead(reloadOrder, new Set(nextThread.messages.map((row) => row.id)), !nextThread.earlierCursor);
          setThread(nextThread);
          setRefreshStale(false);
        }
      } catch {
        // The local suppression or tombstone is already applied; mark stale until the next reconcile refreshes.
        if (alertScope === scope.current) setRefreshStale(true);
      }
      if (alertScope === scope.current) void refreshRef.current();
    } catch (error: unknown) {
      const proof = await alertWriter.check();
      if (alertScope !== scope.current || proof === 'changed') return;
      const details = error && typeof error === 'object' && 'message' in error && typeof (error as { message?: unknown }).message === 'string'
        ? (error as { message: string }).message
        : '';
      setActionError(details.toLowerCase().includes('preservation order')
        ? t('This conversation is under a preservation order, so this message cannot be removed.')
        : t('The message was not removed. Try again.'));
      void haptics.warning();
      reloadNow.current?.();
    } finally {
      if (alertScope === scope.current) messageActionBusy.current = false;
    }
  }

  function requestRemoveOwnMessage(targetMessage: MemberMessage) {
    if (!canRemoveMessage(targetMessage)) return;
    const alertScope = scope.current;
    const alertWriter = writer;
    Alert.alert(
      t('Remove this message?'),
      t('Removing a message permanently deletes its text for everyone in this conversation.'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Remove message'), style: 'destructive', onPress: () => { void confirmRemoveOwnMessage(targetMessage, alertScope, alertWriter); } },
      ],
    );
  }

  if (loading || mode === 'booting') return <Screen><StateMessage title={t('Loading conversation')} body={t('Opening your conversation.')} /></Screen>;
  // #15650: opened on one message (from Later, a link or a search result), an
  // answer without a thread is about that message, as in a channel.
  const selectedMessageGone = Boolean(message) && !loadError;
  if (!thread) return <Screen><StateMessage title={t(selectedMessageGone ? 'Selected message unavailable' : 'Conversation not available')} body={loadError ? catalogLabel(loadError) : t(selectedMessageGone ? 'The message may have been removed, or you may not have access to it.' : 'This conversation may have moved, or your access may have changed.')} action={loadError ? <Button label={t('Try again')} onPress={() => setAttempt((value) => value + 1)} /> : null} />
    {keptDraft ? <View style={styles.keptDraft} testID="conversation-kept-draft">
      <Notice>{t('You can no longer write in this conversation. Your text is kept.')}</Notice>
      <Text selectable style={[styles.keptDraftText, { color: theme.foreground }]}>{keptDraft.texts.join('\n\n')}</Text>
      <Button variant="secondary" label={t('Dismiss')} onPress={dismissKept} />
    </View> : <UnansweredMessages lost={lost} />}</Screen>;

  // Words typed since the press on Reply stay, and so does the cursor that typed them.
  const compose = (kind: 'reply' | 'edit', target: { id: string; author?: string }, body: string) => {
    const begun = sinceReply.begins();
    const typing = kind === 'reply' ? begun : null;
    endSends(); lost.release();
    setComposeAction({ kind, ...target }); setReplyAsked(kind === 'reply' && !typing);
    setDraft(typing ?? (kind === 'edit' ? body : ''));
  };
  const answered = composeAction?.kind === 'reply' ? threadMessages.find((row) => row.id === composeAction.id) : undefined;
  const answeredName = answered ? stewardSenderLabel(answered.senderName, answered.senderKind, t) : composeAction?.author ?? null;

  const writes = Boolean(!thread.readerIsStaff || composeAction || directAudience === 'steward');
  const offersRetry = (sendError === MESSAGE_NOT_CONFIRMED || sendError === MESSAGE_NOT_SENT || sendError === ITEM_NOT_AVAILABLE) && draft.trim() !== '' && !sending;
  // Only the field and Send stand fixed under the messages: what is said about a
  // message is as tall as the phone at the largest text, so it scrolls with them.
  const warning = sendError && `${sendError}${offersRetry ? ' +' : ''}`;
  if (sendError === null || lost.own.current === 'none') atOwnSend.current = false;
  warningNow.current = JSON.stringify([warning, lost.rows.map((row) => [row.id, row.state])]);
  const crowded = fontScale >= STACKED_HEAD_TEXT_SCALE;
  const unionLine = writes && unionBefore && !sendError ? <Body>{unionBefore}</Body> : null;
  const showWarning = (top: number, always: boolean) => {
    // It counts as a new latest message.
    const end = () => placeReader({ kind: 'end', newestChanged: true });
    atOwnSend.current = sendError !== null && lost.own.current !== 'none';
    if (always) { end(); return; }
    // Words that come back into the field make the bar taller, so the warning of
    // somebody who was at the end can begin behind it.
    bar.current?.measureInWindow((_x, barTop, _width, barHeight) => { if (top <= barTop + barHeight) end(); });
  };

  const threadTop = pinned?.contentInset ?? contentStartInset(insets.top);
  // When the status bar is at the side, even a short thread can scroll
  // behind the floating person's name. Clip the viewport at its lower edge.
  const reservedTop = Platform.OS === 'ios' && (insets.left || insets.right) ? threadTop : 0;
  // An edge-to-edge Android window can stay full height with the keyboard up.
  // Pad by the keyboard overlap so the separate composer stays reachable.
  return (
    <KeyboardAvoidingView style={[styles.page, { backgroundColor: theme.background },
      { paddingLeft: insets.left, paddingRight: insets.right }]} behavior="padding">
      <ScrollView
        ref={threadScrollRef}
        style={{ marginTop: reservedTop }}
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        keyboardDismissMode={keyboardDismissModeFor(Platform.OS)}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={(_width, height) => {
          const newest = threadMessages[threadMessages.length - 1]?.id ?? null;
          const layout = prepend.laidOut(height, {
            newest,
            loading: history.status === 'loading',
            scrollTo: (y) => placeReader({ kind: 'anchor', y }),
          });
          // The earlier-history anchor already counted every height change.
          if (layout === 'moved') pendingShift.current = 0;
          if (layout !== 'changed') return;
          if (pendingShift.current && readerPlaced.current) placeReader({ kind: 'keep', y: scrollY.current + pendingShift.current });
          pendingShift.current = 0;
          const newestChanged = newest !== newestMessageID.current;
          newestMessageID.current = newest;
          // A warning that came or went decides for itself whether it is shown.
          const warned = warningNow.current !== warningLaidOut.current;
          warningLaidOut.current = warningNow.current;
          if (warned && !newestChanged) return;
          // Once earlier history or a message's earlier versions are open, only
          // a new latest message moves the reader to the end (placeReader).
          placeReader(message ? { kind: 'linked' } : { kind: 'end', newestChanged });
        }}
        onScroll={(event) => {
          prepend.scrolled(event.nativeEvent.contentOffset.y);
          scrollY.current = event.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        contentContainerStyle={[styles.thread, { paddingTop: threadTop - reservedTop, paddingBottom: spacing.xl }]}
      >
        {/* The person's picture and name float in the top chrome (#13576);
            what kind of conversation it is opens the history. */}
        <Text style={[styles.contactMeta, { color: theme.mutedForeground }]}>{t('Private conversation · active {time}', { time: formatDateTime(thread.conversation.updatedAt) })}{unionNote ? `\n${unionNote}` : ''}</Text>
        {refreshStale ? <Notice>{t('Not updated. Showing the messages that loaded earlier; this tries again shortly.')}</Notice> : null}
        <View style={styles.messages} accessibilityLabel={t('Conversation messages')} onLayout={(event) => { messagesOffset.current = event.nativeEvent.layout.y; }}>
          {replyParent ? <MessageReplies key={`${userID}:${id}:${replyParent}:${replyRevision}`} sourceKind="private" targetID={id} parentID={replyParent}
            onClose={() => setReplyParent(null)} onOpenParent={setReplyParent} onReplyChosen={() => sinceReply.chosen(draftRef.current)} onCompose={(kind, row) => { compose(kind, { id: row.id, author: row.author_name }, row.body); }} /> : null}
          {!replyParent && threadMessages.length > 0 ? <EarlierHistoryControl history={history} onShowEarlier={showEarlier} /> : null}
          {!replyParent ? (
            <NativeArchivedMessagesPanel
              key={archiveScopeKey}
              archived={archive.archived}
              ready={archive.ready}
              failed={archive.failed}
              onRestore={archive.restore}
              onRetry={() => { archive.retry(); marks.retry?.(); }}
              onRefused={() => reloadNow.current?.()}
              onOpenChange={(open) => { if (open) readerPlaced.current = true; }}
              senderName={(row) => (!thread.readerIsStaff && row.senderKind === 'member'
                ? t('You')
                : stewardSenderLabel(row.senderName, row.senderKind, t))}
              bodyText={(row) => (isRedactedMessage({ redacted_at: row.redactedAt, redaction_reason: row.redactionReason })
                ? redactedNotice(row.redactionReason, t)
                : messageWords(row.body, t))}
              isRemoved={(row) => isRedactedMessage({ redacted_at: row.redactedAt, redaction_reason: row.redactionReason })}
              formatTime={formatDateTime}
            />
          ) : null}
          {!replyParent && actionError ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{actionError}</Body> : null}
          {!replyParent && actionStatus ? <Text style={[styles.historyStart, { color: theme.mutedForeground }]}>{actionStatus}</Text> : null}
          {!replyParent && (threadMessages.length === 0 ? <StateMessage title={t('No messages yet')} body={t('Write below to start the conversation.')} /> : visibleMessages.length === 0 ? <Body muted>{t('All messages in this conversation are archived above.')}</Body> : conversationGroups(visibleMessages, (row) => `${row.senderKind}:${row.senderName}`, (row) => formatDay(row.createdAt)).map(({ message, groupStart, newDay }) => {
            const mine = message.senderKind === (thread.readerIsStaff ? 'steward' : 'member');
            const dayLabel = formatDay(message.createdAt);
            const time = formatTime(message.createdAt);
            const bodyText = isRedactedMessage({ redacted_at: message.redactedAt, redaction_reason: message.redactionReason })
              ? redactedNotice(message.redactionReason, t)
              : messageWords(message.body, t);
            // #11607: the fixed steward name in the language on screen.
            const senderLabel = stewardSenderLabel(message.senderName, message.senderKind, t);
            // A screen reader reads sender, time and text for every message,
            // grouped or not, then whether it was edited and its reactions.
            const reactionWords = mode === 'authenticated' && !message.redactedAt ? reactionMarkLabel(message.reactions, language) : '';
            const parentRow = message.parentMessageID ? threadMessages.find((row) => row.id === message.parentMessageID) : undefined;
            const parentAuthor = parentRow ? stewardSenderLabel(parentRow.senderName, parentRow.senderKind, t) : undefined;
            // A reply quotes what it answers inside its bubble,
            // and its replies are a mark on the corner; both are read with the
            // message and opened by the screen reader's named actions.
            const quoted = mode === 'authenticated' && message.parentMessageID ? message.parentMessageID : null;
            const quoteHeading = quoted ? parentMessageLabel(parentAuthor, t) : null;
            const quoteText = parentRow ? (isRedactedMessage({ redacted_at: parentRow.redactedAt, redaction_reason: parentRow.redactionReason }) ? redactedNotice(parentRow.redactionReason, t) : messageWords(parentRow.body, t)) : null;
            const replies = replyCounts[message.id] ?? 0;
            const rowName = spokenMessage([`${senderLabel}, ${time}: ${bodyText}`, quoteHeading, message.editedAt ? t('Edited') : null, replies > 0 ? replyCountLabel(replies, t) : null, reactionWords]);
            // Edited opens the earlier versions of a staff message (#12666).
            const versions = mode === 'authenticated' && hasEarlierVersions(message);
            const versionsShown = versions && versionsOpen === message.id;
            const toggleVersions = () => {
              readerPlaced.current = true;
              keeper.current = message.id;
              setVersionsOpen((current) => (current === message.id ? null : message.id));
            };
            const extraActions = [
              ...(quoted ? [{ name: 'openQuote', label: t('Opens the message this replies to'), run: () => setReplyParent(quoted) }] : []),
              ...(replies > 0 ? [{ name: 'openReplies', label: t('Opens the replies'), run: () => setReplyParent(message.id) }] : []),
              ...(versions ? [{ name: 'earlierVersions', label: t(versionsShown ? 'Hide earlier versions' : 'Earlier versions'), run: toggleVersions }] : []),
            ];
            const menuActions = [
              ...(archive.canArchive && !message.redactedAt ? [{ id: 'archive', label: t('Archive'), run: () => { void archiveMessage(message.id); } }] : []),
              ...(canRemoveMessage(message) ? [{ id: 'remove', label: t('Remove message'), destructive: true, afterClose: true, run: () => { requestRemoveOwnMessage(message); } }] : []),
            ];
            // Their name opens a group only when it is not the person at the top
            // (another steward answering a member's steward thread).
            const namesSender = !mine && groupStart && senderLabel !== personName;
            return (
              <View key={message.id} testID={ownMessageIdentityShown && mode === 'authenticated' && !sharedDemoVisit && !thread.readerIsStaff && message.senderKind === 'member' ? `native-own-message:${userID}:${id}:${message.id}:${Date.parse(message.createdAt)}:${message.id === newestMemberMessageID ? 'latest' : 'earlier'}` : undefined} onLayout={(event) => { rowY.current.set(message.id, event.nativeEvent.layout.y); if (message.id === selectedMessageID) { messageOffset.current = event.nativeEvent.layout.y; placeReader({ kind: 'linked' }); } }} style={[styles.messageBlock, groupStart ? null : styles.messageBlockGrouped]}>
                {groupStart ? (
                  <View style={styles.dayRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <Text style={[styles.dayDivider, { color: theme.mutedForeground }]}>{newDay ? `${dayLabel} · ${time}` : time}</Text>
                  </View>
                ) : null}
                <View style={[styles.bubbleRow, mine ? styles.bubbleRowMine : null]} onLayout={versionsShown ? (event) => { stackY.current.set(message.id, event.nativeEvent.layout.y); } : undefined}>
                  <View style={[styles.bubbleStack, mine ? styles.bubbleStackMine : null]}>
                    {namesSender ? (
                      <View style={styles.senderRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                        <Text style={[styles.sender, { color: theme.foreground }]}>{senderLabel}</Text>
                        {message.senderKind === 'steward' && (previewHat == null || previewHat === 'member') ? (
                          <Text style={[styles.roleLabel, { color: theme.primary }]}>{t("COMMITTEE")}</Text>
                        ) : null}
                      </View>
                    ) : null}
                    <WorkflowMessageActions key={`${userID ?? mode}:${message.id}`} sourceKind="private" messageID={message.id} onSheetClose={() => { namedItems.reload(); marks.retry?.(); }}
                      accessibilityLabel={rowName}
                      separateName={mode === 'authenticated' && !message.redactedAt && chartReference(message.body) !== null}
                      quiet
                      extraActions={extraActions}
                      menuActions={menuActions}
                      knownMarks={{ saved: effectiveMarks.saved.has(message.id), reminder: effectiveMarks.reminded.has(message.id) }}
                      onRefused={() => reloadNow.current?.()}
                      enabled={mode === 'authenticated' && !message.redactedAt}
                      onConfirmed={(state) => {
                        readVersion.current += 1;
                        const confirmedOrder = nextMarkOrder();
                        setConfirmedMarks((current) => ({
                          saved: { ...current.saved, [message.id]: { value: state.saved, order: confirmedOrder } },
                          reminded: { ...current.reminded, [message.id]: { value: state.reminders.length > 0, order: confirmedOrder } },
                        }));
                        setThread((current) => current ? { ...current, messages: current.messages.map((row) => row.id === message.id ? { ...row, reactions: reconcileOwnReactions(row.reactions ?? [], state.reactions) } : row) } : null);
                      }}
                      onReplyChosen={() => sinceReply.chosen(draftRef.current)}
                      onCompose={(kind) => { compose(kind, { id: message.id }, message.body); }}>
                    {(actionState, { openMenu }) => {
                    // The message's own state, once read, wins over the thread read.
                    const saved = actionState ? actionState.saved : effectiveMarks.saved.has(message.id);
                    const reminder = actionState ? actionState.reminders.length > 0 : effectiveMarks.reminded.has(message.id);
                    const marked = Boolean(reactionWords) || replies > 0 || saved || reminder;
                    return (
                    /* #13576: a soft fill with no outline and no pointed corner,
                       theirs neutral and the reader's own in green tint. */
                    <View style={[
                      styles.bubble,
                      { backgroundColor: mine ? theme.secondary : theme.muted },
                      marked ? { marginBottom: bubbleMarksClearance({ replies }) } : null,
                    ]}>
                      {quoted && quoteHeading ? <BubbleQuote heading={quoteHeading} text={quoteText} onPress={() => setReplyParent(quoted)} onLongPress={openMenu} /> : null}
                      {/* SEC-UG-MESSAGE-BODY-LIFECYCLE-20260904: a removed
                          body no longer exists in the database, so the bubble
                          shows why the text is gone rather than an empty
                          bubble a reader would take for a rendering fault. */}
                      {isRedactedMessage({ redacted_at: message.redactedAt, redaction_reason: message.redactionReason })
                        ? <Text
                            accessibilityLabel={redactedNotice(message.redactionReason, t)}
                            style={[styles.bubbleText, styles.bubbleRedacted, { color: theme.mutedForeground }]}
                          >{redactedNotice(message.redactionReason, t)}</Text>
                        : mode === 'authenticated' && chartReference(message.body) ? <LiveChartMessage body={message.body} /> : <Text style={[styles.bubbleText, { color: theme.foreground }]}>{message.body}</Text>}
                      {/* An edited message still says so, inside its bubble; on a
                          staff message the word opens its earlier versions. */}
                      {versions
                        ? <EditedControl open={versionsShown} onToggle={toggleVersions} onLongPress={openMenu} t={t} align={mine ? 'end' : 'start'} />
                        : message.editedAt ? <Text style={[styles.edited, { color: theme.mutedForeground, textAlign: mine ? 'right' : 'left' }]}>{t('Edited')}</Text> : null}
                      {/* Replies, saved, a reminder and the
                          reactions are small marks on the bubble's corner. */}
                      <BubbleCornerMarks mine={mine} replies={replies} onOpenReplies={() => setReplyParent(message.id)} onLongPress={openMenu} saved={saved} reminder={reminder} reactions={reactionWords ? message.reactions ?? [] : []} />
                    </View>
                    );
                    }}
                    </WorkflowMessageActions>
                    {versionsShown ? <VersionsFrame id={message.id} onLaidOut={panelLaidOut} onGone={panelGone}>
                      <MessageEarlierVersions message={message} open align={mine ? 'end' : 'start'} t={t} formatMoment={formatDateTime}
                        load={async (messageID) => listMessageRevisions(await writer.client(), messageID)} />
                    </VersionsFrame> : null}
                  </View>
                </View>
                {itemCards(message.id)}
              </View>
            );
          }))}
        </View>
        <MessageItemCardsFailure failed={namedItems.failed} onRetry={namedItems.reload} />
        <DemoMessageEchoes messages={sharedDemoVisit?.messages.get(practiceTarget)} />
        {!thread.readerIsStaff ? <Text style={[styles.contactMeta, { color: theme.mutedForeground }]}>{(threadUnion[0] && stewardUnions.readers(threadUnion[0])) ?? messageInboxCopy[language].composerBody}</Text> : null}
        {wordsToCopy?.orphaned ? <View style={styles.keptDraft} testID="conversation-kept-draft">
          <Notice>{t(wordsToCopy.action?.kind === 'edit'
            ? 'The message you were editing is no longer here, so your text was not restored to the message box. It is kept here to copy.'
            : 'The message you were answering is no longer here, so your text was not restored to the message box. It is kept here to copy.')}</Notice>
          <Text selectable style={[styles.keptDraftText, { color: theme.foreground }]}>{wordsToCopy.texts.join('\n\n')}</Text>
          <Button variant="secondary" label={t('Dismiss')} onPress={dismissKept} />
        </View> : null}
        {crowded ? unionLine : null}
        <SendWarning lost={lost} shown={sendError} busy={sending} off={!writes} linked={Boolean(message)} toEnd={showWarning}>
          {sendError ? <View style={styles.sendFailure}>
            <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{catalogLabel(sendError)}</Body>
            {/* A message that did not go keeps its text and offers Retry. */}
            {/* Tooling ledger 1445: not after a send that was saved. */}
            {offersRetry ? <View style={styles.choices}>
              <Button label={t('Retry')} variant="secondary" onPress={sharedDemoVisit ? sendPractice : () => { void send(); }} />
              <Button label={t('Discard')} variant="quiet" onPress={() => {
                unconfirmedSend.current = null;
                endSends(); sentWords.forget(); lost.discard();
                setSendError(null); setComposeAction(null); setAttached(null); setDraft('');
              }} />
            </View> : null}
          </View> : null}
        </SendWarning>
      </ScrollView>
      {pickerUsed ? <LazyConversationItemPicker open={pickerOpen} api={items.api} mayOpenTasks={mayOpenTasks} onPick={setAttached} onClose={() => setPickerOpen(false)} /> : null}
      {formOpen ? <LazyConversationFormReader key={`${items.scopeKey}:${formOpen}`} formID={formOpen} onClose={() => setFormOpen(null)} /> : null}
      {/* #13576: the message field floats on its own capsule, with no dock,
          line or fill behind it, in the page (pushed screens keep today's
          bottom bar). */}
      {writes ? <View ref={bar} collapsable={false} style={[styles.composerDock, { paddingBottom: Math.max(insets.bottom, spacing.sm) }]}>
        {composeAction?.kind === 'edit' ? <Button label={t('Cancel editing')} onPress={() => { endSends(); lost.discard(); setComposeAction(null); setDraft(''); }} /> : null}
        {composeAction?.kind === 'reply' ? <ReplyingToStrip name={answeredName} asked={replyAsked} onAnswered={() => setReplyAsked(false)} field={replyField} onCancel={() => {
          if (unconfirmedSend.current?.parentID === composeAction.id) unconfirmedSend.current = null;
          endSends(); lost.discard();
          setSendError(null); setComposeAction(null); setDraft('');
        }} /> : null}
        {crowded ? null : unionLine}
        {/* Ledger 1712: the item stays through a reply or an edit and says it
            waits for the next new message (f); after an unconfirmed send it
            cannot be removed until Retry answers, so the retry keeps its
            operation key (d). */}
        {attached ? <AttachedItem item={attached} waitsForNewMessage={composeAction !== null}
          onRemove={sending || sendError === MESSAGE_NOT_CONFIRMED ? null : () => { setAttached(null); if (sendError) setSendError(null); }} /> : null}
        <View style={[styles.composer, elevation.level2, { backgroundColor: theme.input, borderColor: theme.border }, items.canShare && !composeAction ? styles.composerWithAttach : null]}>
          {items.canShare && !composeAction ? <AttachItemButton sending={sending} onPress={() => { setPickerUsed(true); setPickerOpen(true); }} /> : null}
          <TextInput
            ref={replyField}
            accessibilityLabel={Platform.OS === 'ios' ? undefined : t('Conversation reply')}
            accessibilityHint={composeAction?.kind === 'reply' ? replyingToLabel(answeredName, t) : undefined}
            multiline
            maxLength={4_000}
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={draft}
            // Emptying the field discards the message: the same words written
            // again are a new message.
            onChangeText={(value) => {
              sinceReply.typed();
              draftEdits.invalidate();
              if (!value.trim()) {
                endSends(); lost.discard();
                const retired = sentWords.forget();
                if (retired.size) {
                  setKeptDraft((words) => {
                    if (!words) return null;
                    const remaining = words.texts.filter((item) => !retired.has(item.trim()));
                    return remaining.length ? { ...words, texts: remaining } : null;
                  });
                }
              }
              setDraft(value);
            }}
            placeholder={fontScale >= STACKED_HEAD_TEXT_SCALE ? t('Reply') : t('Conversation reply')}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, { color: theme.foreground, maxHeight: composerMaxHeight(fontScale) }]}
          />
          {/* Send appears once there is text; while a message is going it
              stays, says so, and cannot be pressed twice. */}
          {draft.trim() ? <Pressable
            accessibilityRole="button"
            accessibilityLabel={sending ? t('Sending message') : t('Send message')}
            accessibilityState={{ disabled: sending, busy: sending }}
            disabled={sending}
            onPress={sharedDemoVisit ? sendPractice : () => { void send(); }}
            style={({ pressed }) => [styles.send, { backgroundColor: sending ? theme.muted : theme.primary, opacity: pressed && !sending ? 0.82 : 1 }]}
          >
            <Ionicons name="arrow-up" size={22} color={sending ? theme.mutedForeground : theme.primaryForeground} />
          </Pressable> : null}
        </View>
        {conversationCountShows(draft.length, 4_000) ? <Text style={[styles.counter, { color: theme.mutedForeground }]}>{draft.length.toLocaleString(locale)}/{(4_000).toLocaleString(locale)}</Text> : null}
      </View> : <Body muted>{t('Select a message to reply to it.')}</Body>}
    </KeyboardAvoidingView>
  );
}

// The earlier-versions panel's frame (#12666): it reports each
// layout, and its removal during the commit that removes it, before the
// content's new size arrives.
function VersionsFrame({ id, onLaidOut, onGone, children }: { id: string; onLaidOut: (id: string, y: number, height: number) => void; onGone: (id: string) => void; children: ReactNode }) {
  const gone = useRef(onGone);
  gone.current = onGone;
  useLayoutEffect(() => () => gone.current(id), [id]);
  return <View onLayout={(event) => onLaidOut(id, event.nativeEvent.layout.y, event.nativeEvent.layout.height)}>{children}</View>;
}

function initialsFor(name: string) {
  return name.split(/\s+/).map((part) => part[0] ?? '').join('').slice(0, 2).toUpperCase() || '?';
}

// Copy per redaction reason. The database never sends prose — only the reason
// code — so the phone renders its own sentence, the same way responsive web
// resolves an i18n key.
const REDACTION_NOTICES: Record<string, string> = {
  sender_removed: 'The sender removed this message.',
  staff_removed: 'A committee member removed this message.',
  retention_expired: 'This message passed the retention window and its text was removed.',
  account_closed: 'This message was removed when the account closed.',
};

function redactedNotice(reason: string | null | undefined, t: NativeUiText) {
  const known = redactionReasonOf({ redacted_at: 'set', redaction_reason: reason });
  return t(((known && REDACTION_NOTICES[known]) || 'Message removed.') as Parameters<NativeUiText>[0]);
}

// The top of the loaded history: earlier messages to open, the loading and
// failure states, or the explicit start of the conversation. The button keeps
// one place in the tree through its busy state, so focus stays on it.
function EarlierHistoryControl({ history, onShowEarlier }: { history: ConversationHistory; onShowEarlier: () => void }) {
  const theme = useTheme();
  const { language } = useNativeUi();
  const copy = conversationHistoryCopy(language);
  return (
    <View style={styles.history}>
      {history.status === 'error' ? <Notice>{copy.failed}</Notice> : null}
      {history.hasEarlier ? (
        <Button
          label={history.status === 'error' ? copy.tryAgain : history.status === 'loading' ? copy.loadingEarlier : copy.showEarlier}
          variant="secondary"
          busy={history.status === 'loading'}
          onPress={onShowEarlier}
        />
      ) : (
        <Text accessibilityRole="text" style={[styles.historyStart, { color: theme.mutedForeground }]}>{copy.start}</Text>
      )}
      {history.started && history.status === 'idle' && history.lastLoaded > 0 ? (
        <Text accessibilityLiveRegion="polite" style={[styles.historyStart, { color: theme.mutedForeground }]}>{copy.loaded(history.lastLoaded)}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  keptDraft: { gap: spacing.sm, paddingBottom: spacing.lg },
  keptDraftText: { fontSize: 16, lineHeight: 22, ...typeface.body },
  history: { gap: spacing.sm, paddingBottom: spacing.md },
  historyStart: { fontSize: 13, lineHeight: 18, ...typeface.control, textAlign: 'center' },
  flex: { flex: 1 },
  // Were the bar ever taller than the phone, its top would leave the screen, never the field.
  page: { flex: 1, justifyContent: 'flex-end' },
  thread: { paddingHorizontal: spacing.lg },
  contactMeta: { fontSize: 12, lineHeight: 17, ...typeface.bodyMedium, textAlign: 'center', paddingBottom: spacing.lg },
  // #12802 (audit ios-coordinator-156, android-steward-173): each message reads as
  // one group; the space between messages is wider than the space inside one.
  messages: { gap: spacing.xl },
  messageBlock: { gap: spacing.sm },
  // Back-to-back messages from one sender stay spacing.xs apart under the wider
  // gap between messages (#12802).
  messageBlockGrouped: { marginTop: spacing.xs - spacing.xl },
  dayRow: { alignItems: 'center', paddingVertical: spacing.md },
  dayDivider: { textAlign: 'center', fontSize: 12, lineHeight: 17, ...typeface.controlStrong },
  bubbleRow: { flexDirection: 'row', alignItems: 'flex-start' },
  bubbleRowMine: { justifyContent: 'flex-end' },
  bubbleStack: { maxWidth: '82%', gap: 3 },
  bubbleStackMine: { alignItems: 'flex-end' },
  // #16409: at a large text size the role label moves under the sender's name instead of clipping off the screen.
  senderRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing.sm, paddingLeft: spacing.sm, maxWidth: '100%' },
  sender: { flexShrink: 1, fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  roleLabel: { flexShrink: 1, fontSize: 11, lineHeight: 15, ...typeface.controlStrong, letterSpacing: 0.6 },
  // #13576: soft, even corners all round; no outline and no pointed corner.
  bubble: { borderRadius: 20, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  bubbleRedacted: { fontStyle: 'italic' },
  bubbleText: { fontSize: 16, lineHeight: 22 },
  edited: { fontSize: 12, lineHeight: 16, ...typeface.bodyMedium },
  // Nothing is painted behind the floating field: no fill, no line.
  composerDock: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, gap: spacing.xs },
  sendFailure: { gap: spacing.xs },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  composer: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'flex-end', borderWidth: 1, borderRadius: 24, paddingLeft: spacing.md, paddingRight: 2, paddingVertical: 2 },
  // #14123: + sits at the field's start, its own 48 pt target inside the capsule.
  composerWithAttach: { paddingLeft: 2 },
  counter: { alignSelf: 'flex-end', fontSize: 11, lineHeight: 15, ...typeface.control },
  input: { flex: 1, minHeight: minimumTouchTarget - 4, maxHeight: 120, paddingVertical: 10, fontSize: 16, lineHeight: 22, textAlignVertical: 'center' },
  send: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
});

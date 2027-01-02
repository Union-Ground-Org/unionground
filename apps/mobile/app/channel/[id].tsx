import { asksForSignIn } from '../../src/lib/sessionRestriction';
import { useNativeReplyThreadReader } from '../../src/lib/useNativeReplyThreadReader';
import { useReplyThreadLanding } from '../../src/lib/useReplyThreadLanding';
import { DemoMessageEchoes } from '../../src/components/DemoMessageEchoes';
import { SystemBButtons } from '../../src/theme/buttonSystem';
import { captureSessionWriter } from '../../src/services/supabase';
import { Ionicons } from '@expo/vector-icons';
import { LiveChartMessage } from '../../src/features/SavedPulseCharts';
import { chartReference } from '../../src/lib/savedPulseCharts';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent, type TextInput as NativeTextInput } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { channelOpensAtNewest } from '../../src/lib/chromeGeometry';
import { Text, TextInput } from '../../src/components/Text';
import { ActionsWithDock } from '../../src/components/KeyboardActionDock';
import { useScreenKeyboardRevealBlocks } from '../../src/components/keyboardRevealBlocks';

import { PinnedHeaderScreen, useScreenNameAlreadySpoken } from '../../src/components/PinnedHeader';
import { BlockedPostLine } from '../../src/components/BlockedPostLine';
import { Avatar, Body, Button, Notice, Screen, StateMessage, useOutcomeAnnouncement } from '../../src/components/ui';
import { SpokenOnce } from '../../src/components/SpokenOnce';
import { WorkflowMessageActions } from '../../src/components/WorkflowActions';
import { AddReactionChip, MessageReactionButton, MessageReactionPicker } from '../../src/components/MessageReactions';
import { NativeMessageActions } from '../../src/components/NativeMessageActions';
import { ReplyingToStrip, replyingToLabel } from '../../src/components/ReplyingToStrip';
import { useWordsSinceReply } from '../../src/lib/wordsSinceReply';
import { ChannelPollCard, ClosedChannelPoll } from '../../src/components/ChannelPollCard';
import { MessageReplies, ParentMessageControl, ReplyCountControl, useMessageReplyCounts, type Reply } from '../../src/components/MessageReplies';
import {
  RemoveChannelPostSheet,
  RemovedChannelPostView,
  RemoveOwnPostSheet,
  RemovedTopicTitleNote,
  ReportChannelPostSheet,
} from '../../src/components/ChannelPostModerationSheet';
import {
  channelPostingErrorKey,
  channelPostingRefusalKey,
  isRemovedChannelPost,
  removeChannelPost,
  removeChannelThreadTitle,
  reportChannelPost,
  useChannelPostingRules,
  useChannelPostRights,
  useChannelRemovals,
  type ChannelPostRights,
} from '../../src/lib/channelModeration';
import { channelModerationText, type ChannelModerationCopyKey } from '../../src/lib/channelModerationCopy';
import { messageActionRequest } from '../../../../src/features/messaging/actions.js';
import { parseRemindCommand, remindErrorTextEn, REMIND_USAGE_EN } from '../../../../src/features/messaging/remindCommand.js';
import { createChannelHereReminder, REMIND_HERE_SWITCH, remindHereRefusal, remindHereRefusalTextEn } from '../../../../src/features/messaging/remindHere.js';
import { isFeatureEnabled } from '../../src/lib/featureSwitches';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { attachBusinessRpcProvenance, businessRpcProvenance } from '../../src/services/businessWriters';
import { getSupabaseClient } from '../../src/services/supabase';
import { readsAsLostConnection } from '../../src/lib/fetchNoAnswer';
import { type ChannelMessage } from '../../src/data/demoChannels';
import { liveChannelStore, resolveChannelRoute, withChannelDayLines, type ChannelRouteState } from '../../src/data/liveChannels';
import { channelMessageInReaderLanguage, channelReaderLanguage, shownChannelPost, shownChannelPostText, storedChannelPost, withholdChannelPost } from '../../src/lib/channelContent';
import { CONVERSATION_RECONCILE_MS, conversationHistoryCopy, useConversationHistory } from '../../src/features/useConversationHistory';
import { usePrependAnchor } from '../../src/features/prependAnchor';
import { useChannelStore } from '../../src/data/useChannels';
import { channelControlsApi, useChannelControls, type MentionCandidate } from '../../src/data/channelControls';
import { CHANNEL_BODY_LINE_HEIGHT, ChannelHighlightedBody, ChannelSettingsPanel, MentionPickerPanel, channelHasAnyControl } from '../../src/components/ChannelControls';
import { appendMentionText, channelSettingFor, isChannelControlDisabled, isMuteActive, mentionIdsForBody } from '../../src/lib/channelControlsShared';
import { channelActionNotice, channelLoadFailureNotice, messageInboxCopy, messageWords } from '../../src/lib/messageInboxCopy';
import { haptics } from '../../src/services/haptics';
import { useApp } from '../../src/state/AppProvider';
import { isAuthoritativeReadRefusal, isReadRefusal } from '../../src/lib/readRefusal';
import { needsStepUp } from '../../src/lib/sessionRestriction';
import { provesNothingSaved } from '../../src/lib/typedTextStore';
import { useHeldScreenScope } from '../../src/lib/heldScreenScope';
import { retireResumeDraft, useResumeDraftKey } from '../../src/lib/resumeDraftHolder';
import { connectedWorkflowApi } from '../../src/lib/connectedWorkflows';
import { withReadDeadline } from '../../src/lib/readDeadline';
import { useAlertAnnouncement } from '../../src/lib/useAlertAnnouncement';
import { useRequestGeneration } from '../../src/lib/useRequestGeneration';
import type { NativeUiKey } from '../../src/lib/nativeUiCopy';
import { postAuthorName } from '../../src/lib/postAuthor';
import { useNativeUi } from '../../src/lib/useNativeUi';
import { channelWordsWait, useLeftWords, useSentWords } from '../../src/lib/leftWords';
import { useWordsDropped } from '../../src/lib/rolesHeld';
import { chapterBudgetCopy } from '../../src/lib/chapterBudgetCopy';
import { SendWarning } from '../../src/components/SendWarning';
import { UnansweredMessages } from '../../src/components/UnansweredMessages';
import { createSendKeys, sentAfter, useUnansweredMessages } from '../../src/lib/unansweredMessages';
import { newOperationID } from '../../src/lib/conversationNamedItems';
import { idRefused } from '../../../../src/lib/keyedInsert.js';
import { useNativeGroupClock } from '../../src/lib/useNativeGroupClock';
import { useTheme } from '../../src/theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../../src/theme/tokens';

import { typeface } from '../../src/theme/typeface';
// A body's 48 pt target reaches up over the plain author line (and an
// "@ Mentions you" line) by up to the space one line leaves, so a one-line
// body's words sit next to their author and the footer row with no band of
// space around them; the line grows with the text size, which the body text
// does not cap (cap this too if it ever is), so the reach shrinks to nothing
// once one line fills the target. Under a "Replying to" chip, whose own target
// is above, the body keeps its centred target; so does every body while a
// screen reader may run (NativeMessageActions), so the time and role in the
// author line stay apart for touch exploration.
function bodyReachOverAuthor(fontScale: number): number {
  return Math.max(0, minimumTouchTarget - Math.round(CHANNEL_BODY_LINE_HEIGHT * fontScale) - 2 * spacing.xs);
}

// A PostgREST/PostgreSQL insufficient_privilege refusal: the workspace declined
// the write (closed thread, lost membership), which is not a transport failure.
function isWriteRefusal(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === '42501');
}

const POSTING_REFUSALS: readonly ChannelModerationCopyKey[] = ['posting.archived', 'posting.readOnly', 'posting.staffOnly', 'posting.closed'];
// What stands after a send that did not go through. A sentence about the posting
// rule is kept as its key, so it follows the language in use; `unconfirmed` says
// that an earlier try of the same reminder may have been saved.
type SendFault = string | { key: ChannelModerationCopyKey; unconfirmed?: boolean };
const refusedRule = (fault: SendFault | null) => (fault !== null && typeof fault === 'object' && POSTING_REFUSALS.includes(fault.key) ? fault.key : null);
// Reminders whose session check has not let them go. A screen that closes, or
// whose words another screen of the channel took over, never sends its reminder;
// its number waits with the words, so that screen can say what became of it. It
// is told when one goes out after all.
let reminderChecks = 0;
const heldReminders = new Set<number>();
// The held ones that try again after an answer that was lost: the first try may have been saved.
const retriedReminders = new Set<number>();
const heldListeners = new Set<() => void>();
const onHeldReminders = (listener: () => void) => { heldListeners.add(listener); return () => { heldListeners.delete(listener); }; };
const letReminderGo = (check: number) => { if (heldReminders.delete(check)) for (const listener of [...heldListeners]) listener(); };
// One that went out, or tries again after a lost answer: it may be in Reminders.
const mayBeSaved = (check: number | null | undefined) => check != null && (!heldReminders.has(check) || retriedReminders.has(check));
const REMINDER_UNCONFIRMED = 'We could not confirm that the reminder was set. Check Reminders before sending again.';
const PIN_CONNECTION_LOST = 'We couldn’t reach the server to confirm the pin change. Refresh the channel before trying again.';
const PIN_UNCONFIRMED = 'We couldn’t confirm the pin change. Refresh the channel to check before trying again.';

function pinFailureCopy(error: unknown): NativeUiKey {
  if (error instanceof WriterSessionChanged) return 'The pin change wasn’t sent because we couldn’t verify your sign-in. Try again.';
  const response = businessRpcProvenance(error);
  const fields = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown } : null;
  // A pin change that lost its connection reaches here at status 0 with an
  // empty code and Expo's "fetch failed: …" words (#13653).
  if ((!response || response.httpStatus === 0) && !fields?.code && typeof fields?.message === 'string'
    && readsAsLostConnection(fields.message)) {
    return PIN_CONNECTION_LOST;
  }
  // A gateway response can follow a committed change; its code is not a refusal.
  if (!response?.postgrestShape || response.httpStatus < 400 || response.httpStatus >= 500) {
    return PIN_UNCONFIRMED;
  }
  const { code, message } = fields ?? {};
  if (response.httpStatus === 401 || code === 'PGRST301' || code === 'PGRST302' || code === 'PGRST303') {
    return 'Sign in again to change whether this thread is pinned.';
  }
  if (code === '42501' && asksForSignIn(message)) return 'Verify your sign-in before changing whether this thread is pinned.';
  if (isChannelControlDisabled(error)) return 'Your organization has turned off thread pinning.';
  if (code === '42501') return 'Your account can’t pin or unpin this thread.';
  if (code === 'P0002' && message === 'thread unavailable') return 'The pin didn’t change because this thread is unavailable.';
  if (code === '22023' && message === 'a channel pins at most 10 threads') {
    return 'This channel has reached its limit. Unpin another thread before pinning this one.';
  }
  if (response.httpStatus === 429) return 'The pin didn’t change because there were too many requests. Try again in a moment.';
  return 'The pin change was refused. Try again.';
}

// A PostgREST 4xx with one of these codes rejects the reminder before it runs.
const reminderPreDispatchRefusals = new Set<unknown>(['PGRST202', 'PGRST301', 'PGRST302', 'PGRST303']);
const expiredReminderCopy = {
  en: 'The time for the first reminder has passed. Check Reminders before setting another.',
  es: 'Ya pasó la hora del primer recordatorio. Revisa Recordatorios antes de programar otro.',
};

// What waits for the person's return: the post they were writing, words hidden
// while the channel could not be read, and a reply kept to copy because the
// post it answered is gone.
type UnsentPost = { text: string; replyTo: string | null; replyAuthor: string | null; picked: MentionCandidate[] };
// What a lost post needs to go again as the same one: whom it mentioned and the
// id of a first thread.
type LostPost = UnsentPost & { mentions: readonly string[]; thread: string | null };
// How far behind the server's clock this phone's may run.
const CLOCK_SLACK_MS = 30_000;
type HiddenPost = UnsentPost & { copyOnly?: true; reminder?: number | null };
type LeftPosts = { post: UnsentPost | null; hidden: readonly HiddenPost[]; gone: readonly string[]; reminder?: number | null };

export default function ChannelScreen() {
  const route = useLocalSearchParams<{ id?: string; message?: string; post?: string; reply?: string; thread?: string }>();
  const actor = useApp();
  const { language, t } = useNativeUi();
  const sourceKey = useHeldScreenScope(actor.mode === 'booting', [actor.session?.user.id, route.id, route.message, route.post, route.reply, route.thread], [actor.mode, actor.organizationID, actor.dashboard?.member.chapterID, actor.authorizedRoles, actor.previewHat, route.thread === '1' ? actor.chosenStaffRole : null, route.thread === '1' ? actor.sampleHat : null]);
  const [named, setNamed] = useState<{ scope: typeof sourceKey; name: string | null }>({ scope: sourceKey, name: null });
  const setScreenName = useCallback((name: string | null) => setNamed((previous) => previous.scope === sourceKey && previous.name === name ? previous : { scope: sourceKey, name }), [sourceKey]);
  const channelName = (actor.mode === 'authenticated' || actor.mode === 'preview') && named.scope === sourceKey ? named.name : null;
  // Held here: the content below starts again with every campaign.
  const wordsErased = useWordsDropped(JSON.stringify([actor.session?.user.id, 'channel', route.id]), () => Number(channelWordsWait(route.id ?? '')));
  return (
    <SystemBButtons>
      <PinnedHeaderScreen title={channelName ?? undefined} screenName={t('Channel')} language={language} historyTitle>
        <ChannelContent key={sourceKey} wordsErased={wordsErased} onScreenName={setScreenName} />
      </PinnedHeaderScreen>
    </SystemBButtons>
  );
}

function ChannelContent({ wordsErased, onScreenName }: { wordsErased: boolean; onScreenName: (name: string | null) => void }) {
  const { block, relay } = useScreenKeyboardRevealBlocks();
  const composerReveal = block('channel-send', { dock: true });
  const composerBox = useRef<View>(null);
  const composerRef = useCallback((node: View | null) => {
    composerBox.current = node; composerReveal.block.ref(node);
  }, [composerReveal.block.ref]);
  const params = useLocalSearchParams<{ id: string; post?: string; reply?: string; thread?: string }>();
  const { id, post } = params;
  const replyIntent = params.reply;
  const threadIntent = params.thread;
  const threadsField = useRef<NativeTextInput | null>(null);
  const threadsFieldRef = useCallback((node: NativeTextInput | null) => {
    threadsField.current = node; composerReveal.field.ref(node);
  }, [composerReveal.field.ref]);
  const router = useRouter();
  const theme = useTheme();
  const windowSize = useWindowDimensions();
  const { fontScale } = windowSize;
  const viewportHeight = windowSize.height;
  const bottomInset = useSafeAreaInsets().bottom;
  const actor = useApp();
  const { mode, session, dashboard, previewHat, authorizedRoles, organizationID, memberLanguage, sharedDemoVisit } = actor;
  const settingsDraftKey = useResumeDraftKey(actor, 'channelSettings', id);
  const settingsSendKey = useResumeDraftKey(actor, 'channelSettingSend', id);
  // The saved member language (the profile choice first, as everywhere else on
  // native) drives this screen's own words; posts, names and the channel's
  // name and topic are shown as written.
  const { language, t, catalogLabel } = useNativeUi();
  const { viewerZone, formatMoment } = useNativeGroupClock();
  const copy = messageInboxCopy[language];
  const sourceScope = JSON.stringify([session?.user.id, organizationID, dashboard?.member.chapterID, authorizedRoles, previewHat]);
  const [sourceAttempt, setSourceAttempt] = useState(0);
  const [sourceState, setSourceState] = useState<'loading' | 'ready' | 'missing' | 'failed'>('loading');
  // The linked message this screen last confirmed (#8769): a later check that
  // fails or times out keeps it. A failed first check keeps the post hidden
  // until a read confirms it; a refusal or missing post is unavailable.
  const confirmedSource = useRef<string | null>(null);
  const threadOffset = useRef(0);
  // Where the thread ends inside the page, for the open position (#12802).
  const threadBottom = useRef(0);
  const [draft, setDraftText] = useState('');
  // The id a post gets, kept until one is accepted or the field is emptied, by
  // the person or by the page (setDraft below), so sending again after a lost
  // answer is the same post. It goes by the route: a refresh can turn a
  // channel's row into the row of its first thread.
  const [postKeys] = useState(() => createSendKeys(newOperationID));
  // The same for the thread a channel without one gets with its first post.
  const [threadKeys] = useState(() => createSendKeys(newOperationID));
  // A try of this draft that went out without its key may be stored, so nothing
  // later may be called a repeat. The mark lasts until the draft is over.
  const wentKeyless = useRef(false);
  // #16467: the send whose answer was lost: its words, whom it mentions or the
  // post it answers. Only that can go again as the same message, so with
  // anything else, or once the draft is over, the line says to check first.
  const [lostSend, setLostSend] = useState<string | null>(null);
  const endPosts = useCallback(() => { postKeys.clear(); wentKeyless.current = false; setLostSend(null); }, [postKeys]);
  // Typing, choosing a mention or starting another reply (even to the
  // same post) retires cleanup, not the write or its confirmation.
  const draftEdits = useRequestGeneration('channel-composer');
  // The /remind here whose session check runs, or ran when the words were left.
  const [reminderCheck, setReminderCheck] = useState<number | null>(null);
  const reminderHeld = useSyncExternalStore(onHeldReminders, () => reminderCheck !== null && heldReminders.has(reminderCheck));
  // This screen's own check with the command it sent, `over` once the field was
  // emptied, `again` while that command stands there typed anew, and the one
  // another screen took over with the words.
  const ownCheck = useRef<{ check: number; body: string; over: boolean; again?: boolean } | null>(null);
  const takenCheck = useRef<number | null>(null);
  const reminderAttempt = useRef<{ version: number; spaceId: string; body: string; remindAt: string; over: boolean } | null>(null);
  const sendingNow = useRef(false);
  const setDraft = useCallback((next: Parameters<typeof setDraftText>[0]) => {
    draftEdits.invalidate();
    if (typeof next === 'string') {
      const words = next.trim();
      // Not one that another screen took over: what became of it is said there.
      const own = ownCheck.current?.check === takenCheck.current ? null : ownCheck.current;
      if (!words) {
        // Not while a post is on its way, whose answer may still be lost.
        if (!sendingNow.current) endPosts();
        // The draft is over: what became of its reminder says nothing about the next.
        setReminderCheck(null);
        if (own) { own.over = true; own.again = false; }
        if (reminderAttempt.current) reminderAttempt.current.over = true;
      } else if (own?.body === words) {
        // The command on its way, typed again, is that reminder's own once more.
        // A warning that stands with the words stays.
        own.again = own.over || own.again;
        own.over = false;
        setReminderCheck((shown) => (mayBeSaved(shown) ? shown : own.check));
      } else if (own?.again) {
        // Typed on: another reminder that only begins like it.
        own.over = true; own.again = false;
        setReminderCheck((shown) => (shown === own.check ? null : shown));
      }
    }
    setDraftText(next);
  }, [draftEdits, endPosts]);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  // #15043: a reply whose post turns out removed, unavailable or refused keeps
  // the typed text readable and copyable instead of clearing it; it is never
  // put back as a new post.
  const draftRef = useRef('');
  draftRef.current = draft;
  const [keptReply, setKeptReply] = useState<readonly string[]>([]);
  const sentWords = useSentWords(draft);
  // Words whose channel or linked post could not be read: out of sight until it
  // can be. One entry can return to the field on the next opening; once a second
  // entry joins it, both are copy-only and never put back into the field (#16277).
  const [hidden, setHidden] = useState<readonly HiddenPost[]>([]);
  const unsent = useRef<HiddenPost | null>(null);
  const hideWords = useCallback(() => {
    const words = unsent.current;
    if (!words) return;
    setHidden((earlier) => {
      if (earlier.length === 0) return [words];
      const same = earlier.find((item) => item.text.trim() === words.text.trim());
      if (same) {
        // The later number says more, unless the earlier one already warns.
        const reminder = mayBeSaved(same.reminder) ? same.reminder : words.reminder ?? same.reminder;
        return earlier.map((item): HiddenPost => (item === same ? { ...item, reminder, ...(same.replyTo === words.replyTo ? {} : { copyOnly: true }) } : item));
      }
      return [...earlier.map((item): HiddenPost => ({ ...item, copyOnly: true })), { ...words, copyOnly: true }];
    });
  }, []);
  const keepReply = useCallback((text: string) => setKeptReply((earlier) => (earlier.some((item) => item.trim() === text.trim()) ? earlier : [...earlier, text])), []);
  // Words that were shown to copy and then sent do not wait any longer.
  const letGoOfSent = (sent: string) => {
    setHidden((items) => items.filter((item) => item.text.trim() !== sent));
    setKeptReply((items) => items.filter((item) => item.trim() !== sent));
  };
  // The author of a reply row answered from inside a thread, which the top-level list does not hold (ledger 1438).
  const [replyAuthor, setReplyAuthor] = useState<string | null>(null);
  // Reply was just chosen: its strip and the field come into view (ReplyingToStrip).
  const [replyAsked, setReplyAsked] = useState(false);
  const sinceReply = useWordsSinceReply();
  const [replyCheck, setReplyCheck] = useState<'ready' | 'loading' | 'failed'>('ready');
  const [replyParent, setReplyParent] = useState<string | null>(null);
  // #15989: posts of a blocked person that the reader opened, for this visit only.
  const [openedPosts, setOpenedPosts] = useState<ReadonlySet<string>>(new Set());
  const [replyRevision, setReplyRevision] = useState(0);
  const routeVersion = useRef(0);
  const reminderInFlight = useRef<number | null>(null);
  useLayoutEffect(() => {
    routeVersion.current += 1;
    return () => { routeVersion.current += 1; };
    // Draft, reply and mentions share the held route's owner. A resume hides
    // them until the reset live store and any linked-post check load afresh.
  }, []);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<SendFault | null>(null);
  // A press the channel's rule stops says the rule's sentence again.
  const [ruleAttempt, setRuleAttempt] = useState(0);
  // REQ-UG-REMIND-HERE-20261001: the /remind command's confirmation or help.
  // A reminder confirmation is kept as its instant and note and worded at
  // render, so it follows the group clock that is loaded when it is read (#12334,
  // #12201): a reminder accepted while the clock was still
  // loading must not keep the fallback zone.
  const [sendNotice, setSendNotice] = useState<string | { remindAt: string; note: string } | null>(null);
  // Each /remind gets new notices, even when its words repeat, so each
  // outcome is spoken (A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129).
  const [reminderNoticeAttempt, setReminderNoticeAttempt] = useState(0);
  // The note is the person's own words. A sentence handed to VoiceOver cannot be
  // taken back when the phone locks or changes hands, so the note is never said.
  useOutcomeAnnouncement(sendNotice !== null && typeof sendNotice === 'object' ? t('Reminder set') : null);
  // The staff tip shows only when the organization switch is on; the server
  // enforces the switch either way.
  const [remindHereOn, setRemindHereOn] = useState(false);
  const staffActor = mode === 'authenticated' && authorizedRoles.length > 0;
  useEffect(() => {
    const client = getSupabaseClient();
    if (!staffActor || !client) { setRemindHereOn(false); return undefined; }
    let current = true;
    void Promise.resolve(client.rpc('get_member_organization_configuration')).then((response: { data: unknown; error: unknown }) => {
      if (current) setRemindHereOn(!response.error && isFeatureEnabled(response.data as Parameters<typeof isFeatureEnabled>[0], REMIND_HERE_SWITCH, false));
    }).catch(() => { if (current) setRemindHereOn(false); });
    return () => { current = false; };
  }, [staffActor, sourceScope]);
  // REQ-UG-CHANNEL-CONTROLS-RESTORED-20261001: this screen keeps the
  // worker's presence fresh while open (so @here reaches them), and offers the
  // channel's notification settings, mentions and the staff pin.
  const channelControlsState = useChannelControls({ heartbeat: true });
  const channelControls = channelControlsState.controls;
  const applyChannelSetting = channelControlsState.applySetting;
  const controlsLive = channelControlsState.live;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [picked, setPicked] = useState<MentionCandidate[]>([]);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinNotice, setPinNotice] = useState<{ text: string; failed: boolean; offerRefresh?: boolean; announce?: boolean; refreshAttempt?: number } | null>(null);
  useAlertAnnouncement(pinNotice?.announce ? pinNotice.text : null, pinNotice);
  const blockListUnread = mode === 'authenticated' && liveChannelStore.blockedPeopleUnknown()
    ? t('We could not read your list of blocked people, so a post by one of them may show.') : null;
  useAlertAnnouncement(blockListUnread);
  const [removedHere, setRemovedHere] = useState<Record<string, { removedAt: string }>>({});
  const [removedTitleHere, setRemovedTitleHere] = useState<{ title: string; titleRemovedAt: string } | null>(null);
  // #16126: what became of a report or a removal, said at the post it is about.
  const [moderationNotice, setModerationNotice] = useState<{ text: string; attempt: number; postId: string | null } | null>(null);
  const [replyPostIDs, setReplyPostIDs] = useState<readonly string[]>([]);
  const [moderationSheet, setModerationSheet] = useState<
    | null
    | { kind: 'removeOwn'; postId: string; canRemoveTitle: boolean }
    | { kind: 'removeStaff'; postId: string; caseThread: boolean; canRemoveTitle: boolean }
    | { kind: 'report'; postId: string; caseThread: boolean }
    | { kind: 'removeTitle' }
  >(null);
  // BUG-UG-MESSAGE-REACTION-PARITY-20260904: which message currently has
  // its reaction picker open. Reactions used to be reachable only on a message
  // that already had one, so a fresh message could not be reacted to at all
  // from a phone.
  const [pickerMessageID, setPickerMessageID] = useState<string | null>(null);
  const releaseLost = useRef(() => {});
  const setLostAside = useRef(() => {});
  const retireAuthoring = useCallback(() => {
    routeVersion.current += 1;
    releaseLost.current();
    ownCheck.current = null;
    reminderAttempt.current = null;
    setDraft(''); setReplyTo(null); setReplyParent(null); setPicked([]); setMentionOpen(false);
    setSending(false); setSendError(null); setSendNotice(null); setReplyCheck('ready');
  }, [setDraft]);
  const retireSettings = useCallback(() => {
    retireResumeDraft(settingsDraftKey); retireResumeDraft(settingsSendKey);
  }, [settingsDraftKey, settingsSendKey]);
  const channelScrollRef = useRef<ScrollView>(null);
  const anchoredChannel = useRef<string | null>(null);
  const store = useChannelStore();
  const refreshInProgress = useRef(false);
  const [refreshingChannel, setRefreshingChannel] = useState(false);
  async function refreshChannel(checkPin = false) {
    if (refreshInProgress.current) return;
    const pinAttempt = checkPin ? pinNotice : null;
    const version = routeVersion.current;
    refreshInProgress.current = true;
    setRefreshingChannel(true);
    try {
      const result = await store.refresh();
      if (!pinAttempt || version !== routeVersion.current) return;
      const fresh = result?.kind === 'loaded' ? store.channel(id ?? '') : null;
      // A successful read with no channel already lands on the unavailable screen.
      if (result?.kind === 'loaded' && !fresh) return;
      const notice = fresh
        ? { text: t(fresh.pinnedAt ? 'Channel refreshed. This thread is pinned.' : 'Channel refreshed. This thread is not pinned.'), failed: false, announce: true }
        : { text: result?.kind === 'failed'
          ? channelLoadFailureNotice(copy, result.fault) ?? copy.channelError.unknown
          : t('The channel refresh was interrupted. Try again.'), failed: true, offerRefresh: true,
          refreshAttempt: (pinAttempt.refreshAttempt ?? 0) + 1 };
      // A new failed check should speak even if it got the same answer.
      setPinNotice((current) => current === pinAttempt ? notice : current);
    }
    finally { refreshInProgress.current = false; setRefreshingChannel(false); }
  }
  const storeVersion = useSyncExternalStore(store.subscribe, store.getVersion);
  const channelReadRefused = mode === 'authenticated' && liveChannelStore.readRefused();
  useEffect(() => {
    if (mode === 'booting') { setReplyCheck('loading'); return; }
    if (mode !== 'authenticated' || !replyTo) { setReplyCheck('ready'); return; }
    if (replyCheck !== 'loading' || store.status() !== 'ready') return;
    const api = connectedWorkflowApi();
    if (!api) { setReplyCheck('failed'); return; }
    let current = true;
    // Confirm the held reply's source without hydrating/removing the whole
    // channel: other posts can remain readable when this one was removed.
    void withReadDeadline(api.context({ kind: 'channel_post', id: replyTo })).then((source) => {
      if (!current) return;
      if (!source.available || source.state === 'removed') {
        if (draftRef.current.trim()) keepReply(draftRef.current);
        setLostAside.current();
        retireAuthoring();
      }
      setReplyCheck('ready');
    }).catch((error: unknown) => {
      if (!current) return;
      if (isReadRefusal(error)) {
        if (draftRef.current.trim()) keepReply(draftRef.current);
        setLostAside.current();
        retireAuthoring();
      } else setReplyCheck('failed');
    });
    return () => { current = false; };
  }, [id, mode, replyTo, replyCheck, sourceScope, store, storeVersion, keepReply, retireAuthoring]);
  useEffect(() => {
    if (mode === 'booting') { confirmedSource.current = null; setSourceState('loading'); }
    if (!post || mode !== 'authenticated' || store.status() !== 'ready') return;
    let current = true;
    let pending = false;
    const source = JSON.stringify([id, post, sourceScope]);
    if (confirmedSource.current !== source) setSourceState('loading');
    const check = async () => {
      if (pending) return;
      pending = true;
      let active = true;
      try {
        const available = await withReadDeadline(liveChannelStore.hydrateSource(id, post, () => current && active));
        if (!current) return;
        if (!available) { hideWords(); retireAuthoring(); retireSettings(); }
        confirmedSource.current = available ? source : null;
        setSourceState(available ? 'ready' : 'missing');
      } catch (error) {
        if (!current) return;
        // A permission error or a refused session is the server's answer too (#8798).
        if (isReadRefusal(error)) {
          hideWords();
          retireAuthoring();
          if (isAuthoritativeReadRefusal(error)) retireSettings();
          confirmedSource.current = null; setSourceState('missing'); return;
        }
        setSourceState(confirmedSource.current === source ? 'ready' : 'failed');
      } finally {
        active = false;
        pending = false;
      }
    };
    void check();
    const timer = setInterval(check, 30000);
    return () => { current = false; clearInterval(timer); };
  }, [id, post, mode, sourceScope, sourceAttempt, store, storeVersion, hideWords, retireAuthoring, retireSettings]);
  // Scoped to this route: a reaction or vote that failed in another channel
  // must not surface its notice here.
  const actionDiagnosis = liveChannelStore.actionDiagnosis(id ?? '');
  const resolvedRouteState = resolveChannelRoute(store, id ?? '');
  const routeState: ChannelRouteState = resolvedRouteState.kind === 'ready'
    && mode === 'preview'
    && previewHat === 'member' && resolvedRouteState.channel.locked
    ? { kind: 'missing' }
    : resolvedRouteState;
  useEffect(() => {
    if (mode === 'authenticated' && (routeState.kind === 'missing' || channelReadRefused)) { hideWords(); retireAuthoring(); }
  }, [mode, routeState.kind, channelReadRefused, hideWords, retireAuthoring]);
  useEffect(() => {
    if (mode === 'authenticated' && (routeState.kind === 'missing' || liveChannelStore.authoritativeReadRefused())) retireSettings();
  }, [mode, routeState.kind, storeVersion, retireSettings]);
  // Half-written words are here again after Back, with the post they answer;
  // sent ones are not. Reply threads keep their own. This stays below the
  // effects above, which on opening would undo what it gives back.
  const unsentPost: UnsentPost | null = sentWords.unsent ? { text: draft, replyTo, replyAuthor, picked } : null;
  unsent.current = unsentPost && { ...unsentPost, reminder: reminderCheck };
  const unsentHidden = hidden.filter((item) => !sentWords.wasSent(item.text));
  const unsentGone = keptReply.filter((text) => !sentWords.wasSent(text));
  const giveBack = (left: LeftPosts | null) => {
    // Only with the words that carry its number: once the person wrote something
    // else, nobody but this screen can say what became of the reminder.
    if (!left && reminderCheck !== null && reminderCheck === ownCheck.current?.check && heldReminders.has(reminderCheck)) takenCheck.current = reminderCheck;
    const restorable = !left?.post && left?.hidden.length === 1 && !left.hidden[0]!.copyOnly ? left.hidden[0]! : null;
    const back = left?.post ?? restorable;
    setKeptReply(left?.gone ?? []);
    setHidden(restorable ? [] : left?.hidden ?? []);
    // The number first: words that are this screen's running command take its own.
    setReminderCheck((left?.post ? left.reminder : restorable?.reminder) ?? null);
    setDraft(back?.text ?? ''); setPicked(back?.picked ?? []);
    setReplyTo(back?.replyTo ?? null); setReplyAuthor(back?.replyAuthor ?? null);
    if (back?.replyTo) setReplyCheck('loading');
  };
  useLeftWords<LeftPosts>(id ? `channel:${JSON.stringify([id, threadIntent === '1' ? post ?? null : null])}` : null,
    unsentPost || unsentHidden.length || unsentGone.length ? { post: unsentPost, hidden: unsentHidden, gone: unsentGone, reminder: reminderCheck } : null, giveBack);
  const channel = routeState.kind === 'ready' ? routeState.channel : null;
  // BUG-UG-NATIVE-CHANNEL-HIDES-POSTS-PAST-NEWEST-1000-20261110: the
  // store holds the chapter's newest posts; when that window is full, this
  // thread's earlier posts open above them, page by page, under the same
  // rules as a private conversation's earlier history (useConversationHistory).
  // There is no 30 s reconcile here, so the opened history is read again on
  // that timer instead.
  const live = mode === 'authenticated';
  const earlierCursor = live && channel ? liveChannelStore.earlierCursor(channel.id) : null;
  // The store updates a message in place (a reaction, a confirmed reply), so
  // its version, not the row's identity, says when the newest page changed.
  const newestPage = useMemo(() => {
    if (!channel || !earlierCursor) return null;
    return { messages: channel.messages.flatMap((row) => (row.createdAt ? [{ ...row, createdAt: row.createdAt }] : [])), earlierCursor };
  }, [channel, earlierCursor, storeVersion]);
  // The same language the newest posts are shown in (useChannelStore).
  const contentLanguage = channelReaderLanguage(memberLanguage, dashboard?.member.language, Intl.DateTimeFormat().resolvedOptions().locale);
  const historyChannelID = channel?.id ?? null;
  const [removalRevision, setRemovalRevision] = useState(0);
  const history = useConversationHistory({
    scopeKey: JSON.stringify([historyChannelID, mode, session?.user.id ?? null, removalRevision]),
    thread: newestPage,
    load: async (before) => {
      if (!historyChannelID) throw new Error('Earlier messages did not load. Try again.');
      const page = await liveChannelStore.earlierPosts(historyChannelID, before);
      return { ...page, messages: page.messages.map((row) => channelMessageInReaderLanguage(row, contentLanguage)) };
    },
    revalidateMs: CONVERSATION_RECONCILE_MS,
  });
  // A post shown only from earlier history takes its reactions from the store's
  // latest read or confirmed reaction, so a reaction on it shows at once.
  const windowIDs = new Set((channel?.messages ?? []).map((row) => row.id));
  const rawShownMessages: ChannelMessage[] = history.started && newestPage
    ? withChannelDayLines(history.messages, viewerZone, language).map((row) => {
      if (windowIDs.has(row.id)) return row;
      const current = { ...row, reactions: liveChannelStore.earlierReactions(row.id) ?? row.reactions };
      // A block, or its end, since the page was read: the store's copy follows at once.
      const held = liveChannelStore.earlierWithheld(row.id);
      if (held === undefined || held === Boolean(row.withheld)) return current;
      return held ? withholdChannelPost(current) : shownChannelPost(current);
    })
    : withChannelDayLines(channel?.messages ?? [], viewerZone, language);
  const shownMessages: ChannelMessage[] = useMemo(() => (
    rawShownMessages.some((row) => removedHere[row.id] && !isRemovedChannelPost(row))
      ? rawShownMessages.map((row) => {
          const local = removedHere[row.id];
          if (!local || isRemovedChannelPost(row)) return row;
          return {
            ...storedChannelPost(row, true),
            removedAt: local.removedAt,
            reactions: [],
            mentionsMe: undefined,
            withheld: undefined,
            poll: undefined,
            closedPolls: undefined,
          };
        })
      : rawShownMessages
  ), [rawShownMessages, removedHere, language]);
  // Record 17151: a post that was never answered waits here after the channel was left.
  // The replies of the open thread as last read.
  const [threadReplies, setThreadReplies] = useState<readonly Reply[]>([]);
  // A reply that is sent now is stored later than this. The same words answered
  // the same post before then are another reply.
  const beforeReply = () => new Date(Math.max(Date.now() - CLOCK_SLACK_MS,
    ...[...shownMessages.map((row) => row.createdAt), ...threadReplies.map((row) => row.created_at)].map((at) => Date.parse(at ?? '')).filter(Number.isFinite))).toISOString();
  const lostMentions = useRef<{ body: string; ids: readonly string[] } | null>(null);
  const lostReadable = live && channel !== null && !channelReadRefused && (!post || sourceState === 'ready');
  const lost = useUnansweredMessages<LostPost>({
    item: id ? `channel:${JSON.stringify([id, threadIntent === '1' ? post ?? null : null])}` : null, field: draft, words: sentWords,
    read: lostReadable && !sending && hidden.length === 0,
    writable: lostReadable && channel?.closed !== true,
    // A post's key is its id. A reply has an id of its own and stands in its
    // thread: it waits until that was read, or for Retry, which the server
    // answers with the first one.
    arrived: (sent) => (sent.draft.replyTo
      ? threadReplies.some((row) => row.parent_id === sent.draft.replyTo && row.author_id === session?.user.id && !row.removed_at
        && row.body.trim() === sent.body && sentAfter(row.created_at, sent.after))
      : sent.key !== null && shownMessages.some((row) => row.id === sent.key)),
    keysOf: () => postKeys,
    giveBack: (sent) => {
      const back = sent.draft;
      if (back.thread) threadKeys.carry(String(id), back.thread);
      lostMentions.current = { body: sent.body, ids: back.mentions };
      setDraft(back.text); setPicked(back.picked); setReplyTo(back.replyTo); setReplyAuthor(back.replyAuthor);
      if (back.replyTo) setReplyCheck('loading');
      const words = messageInboxCopy[language];
      if (sent.refused) { setSendError(channelActionNotice(words, 'send')); return; }
      wentKeyless.current = sent.keyless === true;
      setSendError(channelActionNotice(words, sent.keyless ? 'unconfirmedCheck' : 'unconfirmed'));
      setLostSend(sent.intent);
    },
    onArrived: (sent) => {
      sentWords.forget(); setDraft(''); setReplyTo(null); setPicked([]); setSendError(null);
      if (sent.draft.replyTo) setSendNotice(t('Reply sent.'));
    },
    onArrivedAside: (sent) => {
      if (lostSend === sent.intent) setSendError(null);
      if (sent.draft.replyTo) setSendNotice(t('Reply sent.'));
    },
  });
  releaseLost.current = lost.release;
  setLostAside.current = lost.setAside;
  const moderationScope = `${sourceScope}:${channel?.id ?? id ?? ''}`;
  const rightsQueryIDs = useMemo(
    () => [...shownMessages.map((row) => row.id), ...replyPostIDs],
    [shownMessages, replyPostIDs],
  );
  const [postRights, askRights] = useChannelPostRights(rightsQueryIDs, moderationScope, mode === 'authenticated' && Boolean(channel));
  const removedPostCount = shownMessages.filter(isRemovedChannelPost).length;
  const prevRemovedPostCount = useRef(removedPostCount);
  useEffect(() => {
    if (prevRemovedPostCount.current !== removedPostCount) {
      prevRemovedPostCount.current = removedPostCount;
      askRights();
    }
  }, [removedPostCount, askRights]);
  const spaceIdsForRules = useMemo(() => (channel?.spaceID ? [channel.spaceID] : []), [channel?.spaceID]);
  const [postingRules, askPostingRules, rulesStatus, rulesUnread] = useChannelPostingRules(spaceIdsForRules, moderationScope, mode === 'authenticated' && !channelReadRefused && Boolean(channel?.spaceID));
  const spacePostingRule = channel?.spaceID ? postingRules[channel.spaceID] : undefined;
  const postingRefusalKey = channelPostingRefusalKey(spacePostingRule);
  // A missing rule (including an omitted, no-longer-readable space) is not
  // permission. Only a live /remind here write needs this extra proof.
  const reminderRule = rulesStatus === 'ready' && !channel?.closed && spacePostingRule?.refusal === null
    && (spacePostingRule.mode === 'members' || spacePostingRule.mode === 'staff_only') ? spacePostingRule : null;
  const currentReminderRule = useRef(reminderRule);
  useLayoutEffect(() => { currentReminderRule.current = reminderRule; }, [reminderRule]);
  // Try again: the button stays while its check runs. When the answer takes it
  // away, a screen reader goes to the message field, or to the rule's sentence.
  const [ruleAsked, setRuleAsked] = useState(false);
  const ruleLine = useRef<View>(null);
  const ruleRetry = useRef<View>(null);
  useEffect(() => {
    if (!ruleAsked || rulesStatus === 'pending') return;
    setRuleAsked(false);
    if (rulesStatus === 'failed') return;
    // An earlier refusal's sentence gives way to the rule's own answer. The
    // warning that a reminder is unconfirmed stays.
    setSendError((shown) => (refusedRule(shown) ? typeof shown === 'object' && shown?.unconfirmed ? REMINDER_UNCONFIRMED : null : shown));
    requestAnimationFrame(() => {
      const node = ruleRetry.current ? null : ruleLine.current ?? threadsField.current;
      if (node) AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
    });
  }, [ruleAsked, rulesStatus]);
  const titleRemoved = Boolean(channel?.titleRemovedAt || removedTitleHere);
  const prevTitleRemoved = useRef(titleRemoved);
  useEffect(() => {
    if (prevTitleRemoved.current !== titleRemoved) {
      prevTitleRemoved.current = titleRemoved;
      askPostingRules();
    }
  }, [titleRemoved, askPostingRules]);
  const channelChapterID = channel?.chapterID ?? dashboard?.member.chapterID ?? null;
  useChannelRemovals(channelChapterID, channel?.id ?? null, mode === 'authenticated', () => {
    void store.refresh();
    askRights();
    askPostingRules();
    setRemovalRevision((revision) => revision + 1);
    setReplyRevision((revision) => revision + 1);
  });
  const prepend = usePrependAnchor();
  const replyCounts = useMessageReplyCounts('channel', `${session?.user.id}:${id}`, shownMessages.map((row) => row.id), mode === 'authenticated');

  useEffect(() => {
    if (channel) store.markRead(channel.id);
  }, [channel]);

  // Each new mark-read fault remounts its Notice, which speaks it once on
  // VoiceOver and TalkBack alike (#10918); the same words on a later fault
  // are a new outcome, so they are spoken again.
  const markReadDiagnosis = channel ? store.markReadFault(channel.id) : null;
  const announcedMarkReadFault = useRef<unknown>(null);
  const [markReadAttempt, setMarkReadAttempt] = useState(0);
  useEffect(() => {
    if (markReadDiagnosis && markReadDiagnosis !== announcedMarkReadFault.current) setMarkReadAttempt((value) => value + 1);
    announcedMarkReadFault.current = markReadDiagnosis;
  }, [markReadDiagnosis]);

  const threadsReader = useNativeReplyThreadReader({ enabled: threadIntent === '1', root: replyParent, channel: channel?.spaceID ?? null, landedRoot: post });
  useReplyThreadLanding({ scope: sourceScope, root: threadIntent === '1' ? post : undefined, reply: replyIntent === '1',
    ready: Boolean(channel && !channelReadRefused && sourceState === 'ready'), closed: channel?.closed === true,
    open: setReplyParent, compose: (root) => { if (replyTo && draft.trim()) return; setReplyTo(root); setReplyAuthor(null); },
    focus: () => threadsField.current?.focus(),
  });

  // The action notice renders at the end of the channel's scroll content and
  // `anchorCurrentMessages` fires only once per channel, so a reaction or vote
  // that fails above the fold would otherwise append its notice out of sight.
  // Bring it into view; each new fault remounts its Notice, which speaks it
  // once on VoiceOver and TalkBack alike (#10918), as the mark-read fault does.
  const announcedActionFault = useRef<unknown>(null);
  const [actionAttempt, setActionAttempt] = useState(0);
  useEffect(() => {
    const op = actionDiagnosis?.op;
    if (op !== 'reaction' && op !== 'vote') return;
    if (actionDiagnosis === announcedActionFault.current) return;
    announcedActionFault.current = actionDiagnosis;
    requestAnimationFrame(() => channelScrollRef.current?.scrollToEnd({ animated: true }));
    setActionAttempt((value) => value + 1);
  }, [actionDiagnosis]);

  // The pinned bar names the channel before it offers the way back.
  const shownChannelName = removedTitleHere?.title ?? channel?.name ?? null;
  const channelName = mode === 'authenticated' && !channelReadRefused && (!post || sourceState === 'ready') && (!replyTo || replyCheck === 'ready') ? shownChannelName : null;
  useEffect(() => {
    onScreenName(channelName);
    return () => onScreenName(null);
  }, [channelName, onScreenName]);

  // The chapter on screen can change by itself (#17403). What was typed here goes with it, so the page says so.
  const erased = wordsErased ? <Notice accessibilityRole="alert">{chapterBudgetCopy(language).discardBody}</Notice> : null;
  const channelFailed = () => <Screen>{erased}<StateMessage title={t('Channel could not load')}
    body={channelLoadFailureNotice(copy, store.loadFault()) ?? copy.channelError.unknown}
    action={<Button label={t('Try again')} busy={refreshingChannel} onPress={() => { void refreshChannel(); }} />} /><UnansweredMessages lost={lost} /></Screen>;
  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  if (mode === 'booting') return <Screen><StateMessage loading title={t('Channel is loading')} body={t('Checking your current campaign access.')} /></Screen>;
  if (channelReadRefused) {
    const failure = pinNotice?.offerRefresh ? channelLoadFailureNotice(copy, store.loadFault()) : null;
    return <Screen><StateMessage title={t(failure ? 'Channel could not load' : 'Channel not available')}
      body={failure ?? t('This channel does not exist or your current role cannot access it.')} /><UnansweredMessages lost={lost} /></Screen>;
  }
  if (replyTo && routeState.kind === 'error') return channelFailed();
  if (replyTo && replyCheck !== 'ready') return <Screen>{replyCheck === 'failed' ? erased : null}
    <StateMessage
      loading={replyCheck !== 'failed'}
      title={t(replyCheck === 'failed' ? 'Selected message could not load' : 'Loading selected message')}
      body={t(replyCheck === 'failed' ? 'Try again to check the original message before replying.' : 'Checking the original message and current access.')}
      action={replyCheck === 'failed' ? <>
        <Button label={t('Try again')} onPress={() => setReplyCheck('loading')} />
        {/* The words come along, to copy: a waiting reply never locks its channel. */}
        <Button label={t('Open the channel')} variant="secondary" onPress={() => { hideWords(); lost.setAside(); retireAuthoring(); }} />
      </> : undefined}
    />
  </Screen>;
  if (routeState.kind === 'loading') return <Screen><StateMessage loading title={t('Channel is loading')} body={t('Checking your current campaign access.')} /></Screen>;
  if (routeState.kind === 'error') return channelFailed();
  if (post && mode === 'authenticated' && sourceState === 'missing') return <Screen>{erased}<StateMessage title={t('Selected message unavailable')} body={t('The message may have been removed, or you may not have access to it.')} /><UnansweredMessages lost={lost} /></Screen>;
  if (post && mode === 'authenticated' && sourceState === 'failed') return <Screen>{erased}<StateMessage
    title={t('Selected message could not load')}
    body={t('Try again to check this message, or open the channel without it.')}
    action={<>
      <Button label={t('Try again')} onPress={() => { setSourceState('loading'); setSourceAttempt((attempt) => attempt + 1); }} />
      <Button label={t('Open the channel')} variant="secondary" onPress={() => router.replace({ pathname: '/channel/[id]', params: { id } })} />
    </>}
  /><UnansweredMessages lost={lost} /></Screen>;
  if (post && mode === 'authenticated' && sourceState === 'loading') return <Screen><StateMessage loading title={t('Loading selected message')} body={t('Checking the original message and current access.')} /></Screen>;
  if (routeState.kind === 'missing') return <Screen>{erased}<StateMessage title={t('Channel not available')} body={t('This channel does not exist or your current role cannot access it.')} /><UnansweredMessages lost={lost} /></Screen>;
  if (!channel) return null;

  const poll = store.poll();
  const pollRecovery = <View style={styles.channelMenu}>
    <Notice>{copy.pollUnavailable}</Notice>
    <Button label={t('Try again')} variant="secondary" busy={refreshingChannel} onPress={() => { void refreshChannel(); }} />
  </View>;
  const actionNotice = actionDiagnosis && (actionDiagnosis.op === 'reaction' || actionDiagnosis.op === 'vote')
    ? channelActionNotice(copy, actionDiagnosis.op)
    : null;
  // b05-13: whole percentages that sum to 100, apportioned from the live vote
  // counts, instead of three independently rounded fractions.
  const meInitials = dashboard?.member.initials ?? 'ME';
  const meName = dashboard?.member.firstName ? `${dashboard.member.firstName} (you)` : 'You';

  // BUG-UG-MOBILE-CHANNEL-REPLIES-TARGET-THREAD-ID-AND-RESOLVED-THREAD-COMPOSE-20260926:
  // the replies page was handed this row's id, which is a chapter_threads id,
  // while get_member_message_replies takes the chapter_spaces id, so every
  // replies page raised 42501 and rendered "Replies unavailable."; and a thread
  // the workspace has resolved still offered Reply and the composer, so the
  // refusal from reply_to_member_message / the chapter_thread_posts policy
  // surfaced as the generic secure-send notice with the draft left in place.
  // The live row now carries `spaceID` and `closed`; a closed thread shows the
  // closed notice instead of a composer, and a 42501 refusal of a reply send
  // names the closed thread only after the thread's status is re-read as not
  // open (the same code covers session, MFA and access refusals).
  const closed = channel?.closed === true;
  const m = (key: ChannelModerationCopyKey, vars?: Record<string, string | number>) => channelModerationText(language, key, vars);
  const announceModeration = (text: string, postId: string | null) => setModerationNotice((previous) => ({ text, attempt: (previous?.attempt ?? 0) + 1, postId }));
  const moderationLine = moderationNotice ? <Notice key={`mod:${moderationNotice.attempt}`} tone="good" announce={false}>{moderationNotice.text}</Notice> : null;
  // A topic's title, and a post that is no longer on screen, are spoken of at the top.
  const noticePost = moderationNotice && (replyParent ? replyPostIDs.includes(moderationNotice.postId ?? '') : shownMessages.some((row) => row.id === moderationNotice.postId))
    ? moderationNotice.postId : null;
  function startReply(messageID: string, author: string | null = null) {
    // Words typed since the press stay, and so does the cursor that typed them.
    const typing = sinceReply.begins();
    if (closed) { setSendError(channelActionNotice(copy, 'closed')); return; }
    if (postingRefusalKey) { setRuleAttempt((attempt) => attempt + 1); return; }
    lost.release();
    setReplyTo(messageID); setReplyAuthor(author); setDraft(typing ?? ''); setReplyAsked(!typing);
  }

  // REQ-UG-REMIND-HERE-20261001: a draft that starts with /remind is a
  // command and is never posted. The RPC checks staff standing and the
  // organization switch; check the channel's posting rule here too.
  async function remindHere(parsed: NonNullable<ReturnType<typeof parseRemindCommand>>, body: string, retryTime?: string) {
    // Send and Return can arrive together before the busy state renders.
    if (reminderInFlight.current === routeVersion.current) return;
    // A blocked Return must not erase an earlier unconfirmed write's warning.
    if (parsed.kind === 'reminder' && parsed.target === 'here' && channel?.spaceID && !reminderRule) return;
    setSendError(null); setSendNotice(null); setReminderNoticeAttempt((attempt) => attempt + 1);
    if (parsed.kind === 'help') { setSendNotice(`${t("Remind this channel's staff:")}\n${REMIND_USAGE_EN.replaceAll('<what>', t('<what>'))}`); return; }
    if (parsed.kind === 'error') { setSendError(remindErrorTextEn(parsed.code)); return; }
    if (parsed.target !== 'here') { setSendError(remindErrorTextEn('me_not_here')); return; }
    const client = getSupabaseClient();
    if (mode !== 'authenticated' || !client) { setSendError('Channel staff reminders need a signed-in staff account. Preview does not set one.'); return; }
    const spaceId = channel?.spaceID;
    if (!spaceId) { setSendError(remindHereRefusalTextEn('unavailable')); return; }
    const version = routeVersion.current;
    const remindAt = retryTime ?? parsed.remindAt.toISOString();
    const submitted = draftEdits.capture();
    reminderInFlight.current = version;
    const check = ++reminderChecks;
    heldReminders.add(check); ownCheck.current = { check, body, over: false }; setReminderCheck(check);
    // An earlier try may have been saved: known here, unless its draft is over and
    // this is another reminder, or from the visit before that left these words
    // with the warning.
    const attempt = reminderAttempt.current;
    const doubt = (attempt?.version === version && (!attempt.over || attempt.body === body))
      || (reminderCheck !== null && (retriedReminders.has(reminderCheck) || !heldReminders.has(reminderCheck)));
    if (doubt) retriedReminders.add(check);
    setSending(true);
    let dispatched = false;
    let saved = false;
    let lost = false;
    try {
      const writerClient = await captureSessionWriter(session).client();
      // Access can change while the session writer is being checked.
      if (version !== routeVersion.current || takenCheck.current === check) return;
      if (currentReminderRule.current !== reminderRule) {
        // An earlier attempt may have been saved: that warning stands. Said also
        // when the words were edited meanwhile: they were not sent either way.
        setSendError(doubt ? REMINDER_UNCONFIRMED : { key: 'posting.rechecked' });
        return;
      }
      dispatched = true;
      letReminderGo(check);
      await sentWords.during(body, () => createChannelHereReminder({
        rpc: async (name: string, args: Record<string, unknown>) => {
          const { data, error, status }: { data: unknown; error: unknown; status?: unknown } = await writerClient.rpc(name, args);
          return { data, error: attachBusinessRpcProvenance(error, status) };
        },
      }, { spaceId, remindAt, note: parsed.note }));
      saved = true;
      if (version !== routeVersion.current) return;
      reminderAttempt.current = null;
      // Also when the same command was typed again meanwhile: it is this one.
      if (submitted.isCurrent() || draftRef.current.trim() === body) { setDraft(''); setPicked([]); }
      // Drawn with its time and note; only the plain outcome is said aloud.
      setSendNotice({ remindAt, note: parsed.note });
    } catch (error) {
      if (version !== routeVersion.current || takenCheck.current === check) return;
      // An earlier attempt may have been saved: whatever stops its retry, that warning stands.
      const earlier = doubt ? ` ${catalogLabel(REMINDER_UNCONFIRMED)}` : '';
      const postingHint = channelPostingErrorKey(error);
      if (postingHint) {
        setSendError({ key: postingHint, unconfirmed: Boolean(earlier) });
        askPostingRules();
        return;
      }
      const refusal = remindHereRefusal(error);
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      const provenance = businessRpcProvenance(error);
      const definiteRefusal = reminderPreDispatchRefusals.has(code)
        && provenance?.postgrestShape && provenance.httpStatus >= 400 && provenance.httpStatus <= 499;
      const unconfirmed = dispatched && refusal === 'failed' && !definiteRefusal;
      lost = unconfirmed;
      if (unconfirmed) reminderAttempt.current = { version, spaceId, body, remindAt, over: ownCheck.current?.over ?? true };
      setSendError(unconfirmed || (earlier && refusal === 'failed')
        ? REMINDER_UNCONFIRMED
        : earlier ? catalogLabel(remindHereRefusalTextEn(refusal)) + earlier : remindHereRefusalTextEn(refusal));
    } finally {
      if (reminderInFlight.current === version) reminderInFlight.current = null;
      if (version === routeVersion.current) {
        ownCheck.current = null;
        // Taken over: its number stays with the words, wherever they are now.
        if (takenCheck.current !== check) {
          letReminderGo(check);
          // Until a try is confirmed, the doubt stays with the words.
          // Words that came back meanwhile keep a number of their own.
          if (saved || !(doubt || lost)) { retriedReminders.delete(check); setReminderCheck((shown) => (shown === check ? null : shown)); }
        }
        setSending(false);
      }
    }
  }

  function checkPostingAgain() {
    if (rulesStatus === 'pending') return;
    setRuleAsked(true);
    askPostingRules();
  }

  // Until the switches were read, a post that came back keeps the people it was sent with.
  const mentionsIn = (body: string): readonly string[] => (channelControlsState.status !== 'ready' && lostMentions.current?.body === body ? lostMentions.current.ids
    : controlsLive && channelControls.switches.mentions ? mentionIdsForBody(body, picked) : []);
  // What a send is: the same again is the same message, anything else a new one.
  const sendIntent = (body: string) => JSON.stringify(replyTo && mode === 'authenticated' ? ['reply', replyTo, body] : [id, body, mentionsIn(body)]);
  async function send() {
    const clean = draft.trim();
    if (mode !== 'authenticated' || !clean || !channel || sending) return;
    const now = new Date();
    const previous = reminderAttempt.current;
    // The RPC only coalesces an exact future reminder. A newly parsed time
    // can make a second reminder, even if the first has already been sent.
    const retryTime = previous?.version === routeVersion.current && previous.spaceId === channel.spaceID && previous.body === clean
      ? previous.remindAt : undefined;
    if (retryTime && Date.parse(retryTime) <= now.getTime()) {
      setSendNotice(null); setSendError(expiredReminderCopy[language]);
      return;
    }
    const remindCommand = parseRemindCommand(clean, now);
    // A channel that takes no post takes no reminder either. The Send control
    // is disabled on the same rule, and Return on the keyboard must follow it
    // instead of creating the reminder first.
    // Its sentence stands above the field, and is spoken again for this press.
    if (postingRefusalKey) { setRuleAttempt((attempt) => attempt + 1); return; }
    if (sharedDemoVisit && remindCommand?.kind === 'reminder' && remindCommand.target === 'here') {
      setDraft(''); setPicked([]); setSendError(null);
      // Each attempt gets a new Notice, even when the confirmation repeats.
      setReminderNoticeAttempt((attempt) => attempt + 1);
      setSendNotice(t('Practice only. The demo did not set your reminder.'));
      return;
    }
    if (remindCommand) { await remindHere(remindCommand, clean, retryTime); return; }
    if (closed) { setSendError(channelActionNotice(copy, 'closed')); return; }
    if (sharedDemoVisit) {
      sharedDemoVisit.writeMessage(`channel:${channel.id}`, clean);
      setDraft(''); setReplyTo(null); setPicked([]); setSendError(null); setSendNotice(null);
      return;
    }
    setSendNotice(null);
    const version = routeVersion.current;
    const submitted = draftEdits.capture();
    void haptics.impact();
    const intent = sendIntent(clean);
    const asReply = replyTo !== null && mode === 'authenticated';
    const earlier = lost.before(intent);
    const message = { body: clean, intent, key: lost.keyFor(postKeys, intent), after: asReply ? earlier?.after ?? beforeReply() : '',
      draft: { text: draft, replyTo, replyAuthor, picked, mentions: asReply ? [] : mentionsIn(clean), thread: asReply ? null : threadKeys.keyFor(String(id)) }, keyless: wentKeyless.current };
    // Marked before the answer is settled: a channel that was opened again in
    // between reads it with the warning.
    const wentOut = async <R,>(work: () => Promise<R>, failure: (error: unknown) => unknown = (error) => error): Promise<R> => {
      try { return await work(); } catch (error) {
        const failed = failure(error) as { keyless?: boolean; error?: { keyless?: boolean } | null } | null;
        if (failed?.error?.keyless || failed?.keyless) message.keyless = true;
        throw error;
      }
    };
    setSending(true); sendingNow.current = true;
    setSendError(null); setReminderCheck(null);
    try {
      if (replyTo && mode === 'authenticated') {
        const row = await lost.during(message, () => sentWords.during(clean, () => wentOut(async () => messageActionRequest(await captureSessionWriter(session).client(), 'channel', replyTo, 'reply', clean, message.key)))) as Parameters<typeof liveChannelStore.acceptConfirmedReply>[1];
        // Release the confirmed text from hidden copies even when a mid-flight
        // refresh retired authoring and bumped routeVersion (#16345).
        letGoOfSent(clean);
        endPosts();
        if (version !== routeVersion.current) return;
        liveChannelStore.acceptConfirmedReply(channel.id, row);
        reminderAttempt.current = null;
        if (submitted.isCurrent()) { setDraft(''); setReplyTo(null); }
        if (earlier) setSendNotice(t('Reply sent.'));
        setReplyRevision((revision) => revision + 1);
        return;
      }
      const unsaved = () => liveChannelStore.sendUnsaved();
      await lost.during(message, () => sentWords.during(clean, () => wentOut(async () => {
        const sent = await store.send(channel.id, clean, meName, meInitials, message.draft.mentions,
          { post: message.key, thread: threadKeys.keyFor(String(id)) });
        if (!sent) throw new Error('channel post not confirmed');
      }, () => liveChannelStore.lastSendError()), unsaved), unsaved);
      letGoOfSent(clean);
      endPosts();
      threadKeys.clear();
      if (version !== routeVersion.current) return;
      reminderAttempt.current = null;
      if (submitted.isCurrent()) { setDraft(''); setPicked([]); }
    } catch (error) {
      // The store knows only posts; a reply's failure is its own error.
      const failed = replyTo ? error : liveChannelStore.lastSendError();
      if (message.keyless) wentKeyless.current = true;
      if (idRefused(failed)) { postKeys.clear(); threadKeys.clear(); }
      const postingHint = channelPostingErrorKey(error) ?? channelPostingErrorKey(failed);
      if (postingHint) {
        askPostingRules();
        // A reply the channel's rule refuses keeps what was typed and says why,
        // as a new post does (#16430). The reply stays aimed at its post.
        if (version === routeVersion.current) setSendError({ key: postingHint });
      } else {
        // A 42501 also covers session, MFA and access refusals: only the thread's
        // fresh status may select the closed-thread copy.
        const closedNow = replyTo && isWriteRefusal(error) ? await liveChannelStore.threadClosed(channel.id) : false;
        // #16467: with its key a post whose answer was lost can go again as the
        // same post. After a try without one the person checks first.
        const lost = replyTo ? !needsStepUp(error) && !provesNothingSaved(error) && !isReadRefusal(error) : !liveChannelStore.sendUnsaved();
        if (version === routeVersion.current) setSendError(channelActionNotice(copy, closedNow ? 'closed' : lost ? (wentKeyless.current ? 'unconfirmedCheck' : 'unconfirmed') : 'send'));
        setLostSend(intent);
      }
    } finally {
      sendingNow.current = false;
      if (version === routeVersion.current) setSending(false);
    }
  }

  const channelID = channel.id;
  const messages = shownMessages;
  const showEarlier = () => {
    prepend.mark(messages[messages.length - 1]?.id ?? null);
    history.loadEarlier();
  };
  const spaceID = channel.spaceID ?? null;
  const switches = channelControls.switches;
  const highlightKeywords = controlsLive && switches.keywordAlerts && spaceID ? channelSettingFor(channelControls, spaceID).keywords : [];
  const highlightHere = controlsLive && switches.hereMentions;
  const muted = controlsLive && spaceID ? isMuteActive(channelSettingFor(channelControls, spaceID)) : false;
  // A thread-less space row has no thread to pin; staff pin real threads only.
  const isRealThread = spaceID != null && channelID !== spaceID;
  const pinnable = controlsLive && channelControls.canPin && isRealThread;
  const mayRemoveTitle = mode === 'authenticated' && isRealThread && Boolean(spacePostingRule?.maySet) && !titleRemoved && channel.createdBy !== session?.user.id;
  const titleRemoval = spacePostingRule?.removedTitles?.[channelID] ?? null;
  const ownTitle = !titleRemoved && Boolean(session?.user.id) && channel.createdBy === session?.user.id;
  const displayName = removedTitleHere?.title ?? channel.name;
  async function togglePin() {
    if (pinBusy || !pinnable) return;
    const next = !channel?.pinnedAt;
    const version = routeVersion.current;
    const writer = captureSessionWriter(session);
    let acknowledged = false;
    setPinBusy(true);
    setPinNotice(null);
    try {
      await channelControlsApi.setPinned(writer, channelID, next);
      acknowledged = true;
      const current = await writer.isCurrent();
      if (version !== routeVersion.current || !current) return;
      setPinNotice({ text: t(next ? 'Thread pinned.' : 'Thread unpinned.'), failed: false });
      await store.refresh();
    } catch (error) {
      const proof = await writer.check();
      if (version === routeVersion.current && proof !== 'changed' && !acknowledged) {
        const copy = pinFailureCopy(error);
        setPinNotice({ text: t(copy), failed: true, offerRefresh: copy === PIN_CONNECTION_LOST || copy === PIN_UNCONFIRMED });
      }
    } finally {
      if (version === routeVersion.current) setPinBusy(false);
    }
  }
  function anchorCurrentMessages(event: LayoutChangeEvent) {
    // The content's own top is the page's start line (#12802).
    const contentTop = event.nativeEvent.layout.y;
    if (post || anchoredChannel.current === channelID) return;
    anchoredChannel.current = channelID;
    // #12802: a short channel opens at its top; only a thread whose newest
    // message sits below the first screen opens at the newest message. Read in
    // the frame, after the thread has reported its own layout.
    requestAnimationFrame(() => {
      if (!channelOpensAtNewest({ contentTop, threadBottom: threadBottom.current, viewportHeight, bottomInset })) return;
      channelScrollRef.current?.scrollToEnd({ animated: false });
    });
  }

  function togglePost(postID: string) {
    setOpenedPosts((opened) => {
      const next = new Set(opened);
      if (!next.delete(postID)) next.add(postID);
      return next;
    });
  }

  function messageRow(row: ChannelMessage) {
    const removed = isRemovedChannelPost(row);
    const rights = postRights[row.id];
    const withheld = !removed && row.withheld !== undefined && !openedPosts.has(row.id);
    const message = shownChannelPost(row);
    const pickerOpen = !removed && pickerMessageID === message.id;
    const mineByKind = new Set((message.reactions ?? []).filter((entry) => entry.mine).map((entry) => entry.kind));
    // A11Y-UG-MOBILE-CHANNEL-AND-REPLY-ROW-NAMES-OMIT-SENDER-20260915: the
    // post itself was the only labelled control and it was named by its body,
    // while the author sat in a sibling line outside it — VoiceOver read a
    // channel post with no writer. The row now carries `sender: body`, the name
    // the conversation screen already composes, and the author text and the
    // initials avatar leave the accessibility tree so the name is announced
    // once. The role chip and the time stay audible: neither is in the name.
    //
    // The author is a leaf <Text>, and a <Text> *is* the iOS accessibility
    // element: `accessibilityElementsHidden` hides the elements contained
    // within one, so on its own it would have left the name readable on iPhone
    // and removed it only on Android. `accessible={false}` is what takes the
    // node itself out of the iOS tree; the other two props stay for Android's
    // NO_HIDE_DESCENDANTS. The avatar above is the wrapping-View form #2038
    // used, which is correct there because it wraps a component subtree —
    // wrapping this Text instead would put a View into a baseline-aligned row
    // for no gain.
    const author = postAuthorName(message.author, t);
    const spoken = shownChannelPostText(message, language);
    const rowName = `${author}: ${messageWords(spoken, t)}`;
    const channelMenuActions = mode === 'authenticated' && !removed && rights ? [
      ...(rights.removeOwn ? [{
        id: 'removeOwn',
        label: m('removeOwn'),
        destructive: true,
        afterClose: true,
        run: () => setModerationSheet({ kind: 'removeOwn', postId: message.id, canRemoveTitle: Boolean(rights.firstPost && ownTitle) }),
      }] : []),
      ...(rights.removeAsStaff ? [{
        id: 'removeAsStaff',
        label: m('remove'),
        destructive: true,
        afterClose: true,
        run: () => setModerationSheet({ kind: 'removeStaff', postId: message.id, caseThread: Boolean(rights.caseThread), canRemoveTitle: Boolean(rights.firstPost && !titleRemoved) }),
      }] : []),
      ...(rights.report ? [{
        id: 'report',
        label: m('report'),
        afterClose: true,
        run: () => setModerationSheet({ kind: 'report', postId: message.id, caseThread: Boolean(rights.caseThread) }),
      }] : []),
    ] : [];
    const channelMenuNote = mode === 'authenticated' && !removed && rights
      ? rights.reportedByMe
        ? m('reported')
        : (message.mine && !rights.removeOwn)
          ? m(rights.caseThread ? 'refused.caseStaffOnly' : 'refused.staffPostStays')
          : null
      : null;
    // One footer row per message: its reactions, the add-reaction chip, the
    // reply count and, for a signed-in reader, "⋯ Actions" at its end, all in
    // the reply count's quiet chip system (App Store capture review, Nov 7,
    // 2026). A poll's card sits between the text and this row.
    const reactionRow = <>
      {removed ? null : <>
        {(message.reactions ?? []).filter((reaction) => reaction.count > 0).map((reaction) => (
          <MessageReactionButton key={reaction.kind} entry={reaction} showCount chip
            disabled={mode === 'authenticated' && liveChannelStore.reactionPending(message.id, reaction.kind)}
            onPress={() => { void haptics.select(); store.toggleReaction(channelID, message.id, reaction.kind); }} />
        ))}
        <AddReactionChip accessibilityLabel={t('React to the message from {name}', { name: author })} expanded={pickerOpen}
          onPress={() => { void haptics.select(); setPickerMessageID(pickerOpen ? null : message.id); }} />
      </>}
      {(replyCounts[message.id] ?? 0) > 0 ? <ReplyCountControl count={replyCounts[message.id] ?? 0} onPress={() => setReplyParent(message.id)} /> : null}
    </>;
    const footerInActions = mode === 'authenticated';
    const featuredPollID = !removed && footerInActions ? liveChannelStore.featuredPollID(channelID, message.id) : null;
    const hasFeaturedPoll = !removed && (footerInActions ? featuredPollID !== null : message.poll);
    const featuredPoll = hasFeaturedPoll && poll ? (
      <ChannelPollCard poll={poll} members={channel?.members} language={language} theme={theme}
        onVote={(index) => { void haptics.select(); store.vote(index); }} />
    ) : hasFeaturedPoll ? pollRecovery : null;
    const closedPolls = !removed && mode === 'authenticated' && !channelReadRefused ? message.closedPolls : undefined;
    const pollBlock = featuredPoll || closedPolls?.length ? <>
      {featuredPoll}
      {closedPolls?.filter((entry) => entry.id !== featuredPollID).map((entry) => <ClosedChannelPoll key={entry.id} pollID={entry.id}
        question={entry.question} language={language} theme={theme}
        load={() => liveChannelStore.closedPollTally(channelID, message.id, entry.id)} />)}
    </> : null;
    return (
      <View key={message.id} onLayout={(event) => { if (message.id === post && !(sendLine !== null && lost.own.current !== 'none')) channelScrollRef.current?.scrollTo({ y: Math.max(0, threadOffset.current + event.nativeEvent.layout.y - 20), animated: false }); }}>
        {message.day ? (
          <View style={styles.dayRow}>
            <View style={[styles.dayChip, { borderColor: theme.border, backgroundColor: theme.card }]}>
              <Text style={[styles.dayText, { color: theme.foreground }]}>{message.day}</Text>
            </View>
          </View>
        ) : null}
        {message.newDivider ? (
          <View accessible style={styles.newDivider} accessibilityLabel={t('New messages')}>
            <View style={[styles.newLine, { backgroundColor: theme.destructive }]} />
            <Text style={[styles.newText, { color: theme.destructive }]}>{t('NEW')}</Text>
          </View>
        ) : null}
        {!removed && row.withheld ? <BlockedPostLine open={!withheld} onToggle={() => togglePost(row.id)} /> : null}
        {withheld && noticePost === message.id ? moderationLine : null}
        {withheld ? null : <View style={styles.msgRow}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Avatar square initials={message.initials} size={38} glowSelf={Boolean(message.mine)} glowUserId={message.mine ? null : message.authorId ?? null} />
          </View>
          <View style={styles.msgBody}>
            <View style={styles.nameLine}>
              <Text accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.author, { color: theme.foreground }]}>{author}</Text>
              {message.role ? (
                <View style={[styles.roleChip, { backgroundColor: theme.secondary }]}>
                  <Text style={[styles.roleText, { color: theme.secondaryForeground }]}>{t(message.role)}</Text>
                </View>
              ) : null}
              <Text style={[styles.time, { color: theme.mutedForeground }]}>{formatMoment(message.createdAt) ?? t('Time unavailable')}</Text>
            </View>
            {!removed && message.mentionsMe ? <Text accessibilityLabel={t('Mentions you')} style={[styles.mentionChip, { color: theme.primary }]}>{t('@ Mentions you')}</Text> : null}
            {mode === 'authenticated' && message.parentMessageID ? <ParentMessageControl align="start" beforeBody author={postAuthorName(messages.find((row) => row.id === message.parentMessageID)?.author, t)} onPress={() => setReplyParent(message.parentMessageID ?? null)} /> : null}
            {removed ? (
              <>
                <RemovedChannelPostView removedAt={message.removedAt!} removal={rights?.removal ?? null} />
                {(replyCounts[message.id] ?? 0) > 0 ? <View style={styles.reactions}>{reactionRow}</View> : null}
              </>
            ) : mode === 'authenticated' ? <WorkflowMessageActions key={`${session?.user.id ?? mode}:${message.id}`} sourceKind="channel" messageID={message.id} offerReply={!closed && !postingRefusalKey} menuActions={channelMenuActions} menuNote={channelMenuNote} footer={footerInActions ? reactionRow : undefined} aboveFooter={footerInActions ? pollBlock : undefined} reachAbove={message.parentMessageID ? undefined : bodyReachOverAuthor(fontScale)} accessibilityLabel={rowName} separateName={chartReference(spoken) !== null} onConfirmed={(state) => liveChannelStore.acceptConfirmedActions(channelID, message.id, state.reactions)} onReplyChosen={() => sinceReply.chosen(draftRef.current)} onCompose={() => { startReply(message.id); }}>{chartReference(spoken) ? <LiveChartMessage body={spoken} /> : <ChannelHighlightedBody body={spoken} keywords={highlightKeywords} here={highlightHere} />}</WorkflowMessageActions> : <View accessible accessibilityLabel={rowName}><Body>{spoken}</Body></View>}
            {/* BUG-UG-NATIVE-MESSAGE-INERT-CONTROLS-20260904: attachment
                cards exist only in the seeded PREVIEW fixtures — the live store
                never produces one — and the card is deliberately not a control,
                because there is nothing stored to open. The mode guard makes
                that structural rather than incidental. */}
            {mode === 'preview' && message.attachment ? (
              <View
                accessibilityRole="text"
                accessibilityLabel={t('Preview sample attachment {name}, {meta}. Not a stored file.', { name: message.attachment.name, meta: message.attachment.meta })}
                style={[styles.attachment, { borderColor: theme.border }]}
              >
                <View style={[styles.attachmentIcon, { backgroundColor: theme.secondary }]}>
                  <Ionicons name="document-text-outline" size={18} color={theme.secondaryForeground} />
                </View>
                <View style={styles.flex}>
                  <Text style={[styles.attachmentName, { color: theme.foreground }]}>{message.attachment.name}</Text>
                  <Text style={[styles.attachmentMeta, { color: theme.mutedForeground }]}>{message.attachment.meta}</Text>
                </View>
              </View>
            ) : null}
            {!removed && rights?.reportedByMe ? <Text style={[styles.reportedNote, { color: theme.mutedForeground }]}>{m('reported')}</Text> : null}
            {noticePost === message.id ? moderationLine : null}
            {removed || footerInActions ? null : <>{pollBlock}<View style={styles.reactions}>{reactionRow}</View></>}
            {pickerOpen ? <MessageReactionPicker mine={[...mineByKind]}
              disabled={mode === 'authenticated' && liveChannelStore.reactionPending(message.id)}
              onReact={(kind) => { void haptics.select(); store.toggleReaction(channelID, message.id, kind); }} /> : null}
            {/* BUG-UG-NATIVE-MESSAGE-INERT-CONTROLS-20260904: the reply
                count was rendered in the accent colour with no handler, so it
                read as a link to a thread that does not exist on this screen.
                It is status text now — muted, explicitly non-actionable — and
                it becomes a control again only when a thread route exists to
                open. */}
            {message.threadHint ? (
              <Text
                accessibilityRole="text"
                accessibilityLabel={t('{hint}. Replies are not openable from this screen yet.', { hint: message.threadHint })}
                style={[styles.threadHint, { color: theme.mutedForeground }]}
              >{message.threadHint}</Text>
            ) : null}
          </View>
        </View>}
      </View>
    );
  }

  const command = spaceID && !sharedDemoVisit && !reminderRule && !postingRefusalKey ? parseRemindCommand(draft.trim()) : null;
  const needsRule = command?.kind === 'reminder' && command.target === 'here';
  const sendDisabled = sending || !draft.trim() || Boolean(postingRefusalKey) || needsRule;
  // The rule's sentence stands once, above the field: the rule as last read, or
  // the reason the server just gave for refusing a send.
  const refused = refusedRule(sendError);
  const ruleKey = postingRefusalKey ?? refused;
  const checkingRule = rulesStatus === 'pending';
  const showsCheck = needsRule || (ruleAsked && rulesStatus !== 'ready') || (ruleKey !== null && rulesUnread);
  const leftReminder = reminderCheck === null || sending ? null
    : reminderHeld && !retriedReminders.has(reminderCheck) ? m('posting.leftDuringCheck') : catalogLabel(REMINDER_UNCONFIRMED);
  const sendLine = sendError !== null && typeof sendError === 'object'
    ? refused === null ? m(sendError.key) : sendError.unconfirmed ? REMINDER_UNCONFIRMED : null
    : sendError === channelActionNotice(copy, 'unconfirmed') && sendIntent(draft.trim()) !== lostSend ? channelActionNotice(copy, 'unconfirmedCheck') : sendError;
  // Said once: the line of the last send may carry the same warning. Another
  // sentence, about words that came back, stands beside it.
  const warned = sendLine !== null && (sendLine === expiredReminderCopy[language] || catalogLabel(sendLine).includes(catalogLabel(REMINDER_UNCONFIRMED)));
  const reminderLine = warned && leftReminder === catalogLabel(REMINDER_UNCONFIRMED) ? null : leftReminder;
  const discardPost = () => { sentWords.forget(); lost.discard(); setDraft(''); setReplyTo(null); setPicked([]); setSendError(null); };
  // Retry repeats what was sent under its key. Without one the line says to check first, and only Send goes on.
  const offersRetry = sendLine === channelActionNotice(copy, 'send') || sendLine === channelActionNotice(copy, 'unconfirmed');
  const offersDiscard = !sending && draft.trim() !== '' && (offersRetry || (sendLine !== null && sendIntent(draft.trim()) === lostSend));
  const hiddenDoubt = unsentHidden.some(({ reminder }) => mayBeSaved(reminder));
  const answeredName = replyTo ? postAuthorName(messages.find((row) => row.id === replyTo)?.author, t) ?? replyAuthor : null;
  // Above the field on the page. The dock has no field: there all of it stands in one row.
  const sendWarning = sendLine ? <>
    <Notice key={`error:${reminderNoticeAttempt}`}>{catalogLabel(sendLine)}</Notice>
    {offersDiscard ? <View style={styles.choices}>
      {offersRetry && !sendDisabled ? <Button label={t('Retry')} variant="secondary" onPress={() => { void send(); }} /> : null}
      <Button label={t('Discard')} variant="quiet" onPress={discardPost} />
    </View> : null}
  </> : null;
  const otherNotice = sendNotice || reminderLine ? <>
    {reminderLine ? <Notice>{reminderLine}</Notice> : null}
    {sendNotice ? <Notice key={`sent:${reminderNoticeAttempt}`} announce={typeof sendNotice === 'string'}>{typeof sendNotice === 'string' ? sendNotice : t("This channel's staff will be reminded {when}: {note}", { when: formatMoment(sendNotice.remindAt) ?? t('Time unavailable'), note: sendNotice.note })}</Notice> : null}
  </> : null;
  const composerNotice = sendWarning || otherNotice ? <>{sendWarning}{otherNotice}</> : null;
  return (
    <Screen
      scrollRef={channelScrollRef}
      onScrollOffset={(y) => prepend.scrolled(y)}
      onContentHeight={(height) => {
        prepend.laidOut(height, {
          newest: messages[messages.length - 1]?.id ?? null,
          loading: history.status === 'loading',
          scrollTo: (y) => channelScrollRef.current?.scrollTo({ y, animated: false }),
        });
      }}
    >
      <View onLayout={anchorCurrentMessages} style={styles.channelContent}>
      {relay}
      <View style={styles.header}>
        <ChannelHeaderLead
          heading={<Heading2 name={channel.name} theme={theme} />}
          name={channel.name}
          actions={(spaceID && channelHasAnyControl(channelControls)) || pinnable || mayRemoveTitle ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('Channel actions')}
              accessibilityState={{ expanded: actionsOpen }}
              onPress={() => setActionsOpen((open) => !open)}
              style={[styles.mentionButton, { backgroundColor: theme.secondary, borderColor: theme.border }]}>
              <Ionicons name="ellipsis-horizontal" size={22} color={theme.secondaryForeground} accessibilityElementsHidden />
            </Pressable>
          ) : null}
          /* A private channel says so on its own line, whether or not the
             name moved to the title row beside Back, and once for a screen
             reader. */
          status={channel.locked ? <PrivateChannelStatus label={t('Private channel')} theme={theme} /> : null}
          topic={<Body muted>{`${switches.channelPinning && channel.pinnedAt ? t('Pinned · ') : ''}${muted ? t('Muted · ') : ''}${channel.members ? t('{n} people · ', { n: channel.members }) : ''}${channel.topic}`}</Body>}
        />
        <RemovedTopicTitleNote removedNow={Boolean(removedTitleHere)} removal={titleRemoval} />
        {actionsOpen ? (
          <View style={styles.channelMenu} onAccessibilityEscape={() => setActionsOpen(false)}>
            {spaceID && channelHasAnyControl(channelControls) ? (
              <Button label={settingsOpen ? t('Hide channel notifications') : t('Channel notifications')} variant="secondary"
                onPress={() => { setSettingsOpen((open) => !open); setActionsOpen(false); }} />
            ) : null}
            {pinnable ? <Button label={channel.pinnedAt ? t('Unpin thread') : t('Pin thread')} variant="secondary" busy={pinBusy} onPress={() => { void togglePin(); }} /> : null}
            {mayRemoveTitle ? <Button label={m('topicTitle.remove')} variant="destructive" onPress={() => { setActionsOpen(false); setModerationSheet({ kind: 'removeTitle' }); }} /> : null}
          </View>
        ) : null}
        {/* Spoken once, from one place: the line itself moves when its reply leaves the page. */}
        {moderationNotice ? <SpokenOnce key={`mod-said:${moderationNotice.attempt}`} text={moderationNotice.text} /> : null}
        {noticePost === null ? moderationLine : null}
        {pinNotice?.failed ? <>
          <Notice key={pinNotice.refreshAttempt} accessibilityRole="alert" fitWords>{pinNotice.text}</Notice>
          {pinNotice.offerRefresh ? <Button label={t('Refresh channel')} variant="secondary" busy={refreshingChannel}
            onPress={() => { void refreshChannel(true); }} /> : null}
        </> : pinNotice ? <Body muted>{pinNotice.text}</Body> : null}
        {settingsOpen && spaceID ? <ChannelSettingsPanel spaceID={spaceID} controls={channelControls} onSaved={applyChannelSetting}
          resumeItemID={id} freshAccess={channelControlsState.status === 'ready'} /> : null}
      </View>
      {markReadDiagnosis ? <Notice key={markReadAttempt}>{copy.markReadError}</Notice> : null}
      {channel.pollUnavailable && !messages.some((message) => liveChannelStore.featuredPollID(channelID, message.id)) ? pollRecovery : null}
      {blockListUnread ? <Body muted>{blockListUnread}</Body> : null}
      <View style={styles.thread} accessibilityLabel={t('Messages in {name}', { name: channel.name })} onLayout={(event) => { threadOffset.current = event.nativeEvent.layout.y; threadBottom.current = event.nativeEvent.layout.y + event.nativeEvent.layout.height; }}>
        {!replyParent && newestPage ? <EarlierChannelHistory status={history.status} hasEarlier={history.hasEarlier} started={history.started} lastLoaded={history.lastLoaded} onShowEarlier={showEarlier} /> : null}
        {replyParent ? <MessageReplies {...threadsReader} readStatusFailure={language === 'es' ? 'No se pudo confirmar el estado de lectura. Actualiza el hilo para reintentarlo.' : 'Read status could not be confirmed. Refresh the thread to try again.'} key={`${session?.user.id}:${id}:${replyParent}:${replyRevision}`} sourceKind="channel" targetID={channel.spaceID ?? channelID} parentID={replyParent} offerReply={!closed && !postingRefusalKey}
          onReplyChosen={() => sinceReply.chosen(draftRef.current)}
          channelModeration={mode === 'authenticated' ? {
            postRights,
            removedHere,
            currentUserId: session?.user.id ?? null,
            onIdsLoaded: setReplyPostIDs,
            onRepliesRead: setThreadReplies,
            notice: noticePost === null ? null : { postId: noticePost, line: moderationLine },
            onAction: (action: { kind: 'removeOwn' | 'removeStaff' | 'report'; postId: string; rights: ChannelPostRights }) => {
              if (action.kind === 'removeOwn') setModerationSheet({ kind: 'removeOwn', postId: action.postId, canRemoveTitle: Boolean(action.rights.firstPost && ownTitle) });
              else if (action.kind === 'removeStaff') setModerationSheet({ kind: 'removeStaff', postId: action.postId, caseThread: Boolean(action.rights.caseThread), canRemoveTitle: Boolean(action.rights.firstPost && !titleRemoved) });
              else setModerationSheet({ kind: 'report', postId: action.postId, caseThread: Boolean(action.rights.caseThread) });
            },
          } : undefined}
          onClose={() => { setReplyParent(null); setReplyPostIDs([]); setThreadReplies([]); }} onOpenParent={setReplyParent} onCompose={(_kind, row) => { startReply(row.id, postAuthorName(row.author_name, t)); }} /> : messages.map(messageRow)}
        <DemoMessageEchoes messages={sharedDemoVisit?.messages.get(`channel:${channelID}`)} />
      </View>
      {/* BUG-UG-NATIVE-MESSAGE-INERT-CONTROLS-20260904: this composer used
          to open with a plus glyph inside a plain View — no role, no label, no
          handler — that looked exactly like an attach control. There is no
          authorized channel file workflow on this screen, so the honest fix is
          that the affordance is absent until one exists rather than present and
          dead. tests/mobile-message-controls-contract.test.js fails if any
          visible control here regains that shape. */}
      {unsentGone.length > 0 ? <View style={styles.keptReply} testID="channel-kept-reply">
        {/* Only the reply is gone; new posts still work here (#15075). */}
        <Notice>{t('The post you were replying to is no longer available, so your reply was not sent. Your text is kept here to copy.')}</Notice>
        <Text selectable style={[styles.keptReplyText, { color: theme.foreground }]}>{unsentGone.join('\n\n')}</Text>
        <Button variant="secondary" label={t('Dismiss')} onPress={() => setKeptReply([])} />
      </View> : null}
      {unsentHidden.length > 0 || (closed && sentWords.unsent) ? <View style={styles.keptReply} testID="channel-kept-post">
        <Notice>{t('Your message was not sent. You can copy it from here:')}</Notice>
        {hiddenDoubt ? <Notice>{catalogLabel(REMINDER_UNCONFIRMED)}</Notice> : null}
        <Text selectable style={[styles.keptReplyText, { color: theme.foreground }]}>{unsentHidden.length > 0 ? unsentHidden.map((item) => item.text).join('\n\n') : draft}</Text>
        <Button variant="secondary" label={t('Dismiss')} onPress={() => { if (unsentHidden.length > 0) setHidden([]); else { setDraft(''); setReplyTo(null); setPicked([]); } }} />
      </View> : null}
      <SendWarning lost={lost} shown={sendLine} busy={sending} docked={composerReveal.docked} linked={Boolean(post)} field={composerBox}>
        {composerReveal.docked ? null : sendWarning}
      </SendWarning>
      {closed ? <Notice>{channelActionNotice(copy, 'closed')}</Notice> : <>
      {ruleKey ? <View ref={ruleLine} accessible><Notice key={ruleAttempt}>{m(ruleKey)}</Notice></View> : null}
      {showsCheck ? <>
        <Notice>{m(checkingRule ? 'posting.checking' : 'posting.unconfirmed')}</Notice>
        {!checkingRule || ruleAsked || rulesUnread ? <Button focusRef={ruleRetry} variant="secondary" label={m('tryAgain')} busy={checkingRule} onPress={checkPostingAgain} /> : null}
      </> : null}
      {(!postingRefusalKey || draft.trim().length > 0) ? <>
      {replyTo ? <ReplyingToStrip name={answeredName} asked={replyAsked} onAnswered={() => setReplyAsked(false)} field={threadsField} onCancel={() => { lost.discard(); setReplyTo(null); setDraft(''); }} /> : null}
      {!replyTo && controlsLive && switches.mentions && spaceID ? (
        <MentionPickerPanel spaceID={spaceID} disabled={sending} open={mentionOpen} onClose={() => setMentionOpen(false)} onPick={(person) => {
          setPicked((current) => current.some((item) => item.id === person.id) ? current : [...current, person]);
          setDraft((current) => appendMentionText(current, person));
        }} />
      ) : null}
      <View {...composerReveal.block} style={[styles.composer, { backgroundColor: theme.card, borderColor: theme.border }]} ref={composerRef}>
        {!replyTo && controlsLive && switches.mentions && spaceID ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('Mention someone')}
            accessibilityState={{ disabled: sending, expanded: mentionOpen }} disabled={sending}
            onPress={() => setMentionOpen((open) => !open)}
            style={[styles.mentionButton, { backgroundColor: sending ? theme.muted : theme.secondary, borderColor: theme.border }]}>
            <Ionicons name="at-outline" size={22} color={sending ? theme.mutedForeground : theme.secondaryForeground} accessibilityElementsHidden />
          </Pressable>
        ) : null}
        <TextInput
          {...composerReveal.field}
          ref={threadsFieldRef}
          accessibilityHint={replyTo ? replyingToLabel(answeredName, t) : undefined}
          accessibilityLabel={t('Message {name}', { name: displayName })}
          value={draft}
          onChangeText={(value) => {
            sinceReply.typed();
            if (!value.trim()) {
              const retired = sentWords.forget();
              lost.discard();
              if (retired.size) {
                setHidden((items) => items.filter((item) => !retired.has(item.text.trim())));
                setKeptReply((items) => items.filter((item) => !retired.has(item.trim())));
              }
            }
            setDraft(value);
          }}
          placeholder={t('Reply')}
          placeholderTextColor={theme.quietForeground}
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          style={[styles.input, { color: theme.foreground }]}
          onSubmitEditing={() => { void send(); }}
          returnKeyType="send"
        />
        <ActionsWithDock reveal={composerReveal} notice={composerNotice}>
          {/* blocked-control: posting and permission notices above the composer */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Send message')}
            accessibilityState={{ busy: sending || (needsRule && rulesStatus === 'pending'), disabled: sendDisabled }}
            disabled={sendDisabled}
            onPress={() => { void send(); }}
            style={[styles.send, { backgroundColor: !sendDisabled ? theme.compass : theme.muted }]}
          >
            {/* One send affordance in every state, muted when it cannot fire. The
                disabled state used to swap in a microphone, which reads as the
                voice note this screen cannot record — the same broken promise as
                the inert add glyph above. */}
            <Ionicons name="arrow-up" size={20} color={!sendDisabled ? theme.compassForeground : theme.mutedForeground} />
          </Pressable>
        </ActionsWithDock>
      </View>
      </> : null}
      </>}
      {composerReveal.docked ? null : otherNotice}
      {actionNotice ? <Notice key={actionAttempt}>{actionNotice}</Notice> : null}
      {remindHereOn && !closed && (sharedDemoVisit ? !postingRefusalKey : reminderRule) ? <Body muted>{t("To remind this channel's staff, type /remind here, a time like tomorrow 9am, then your note.")}</Body> : null}
      <Body muted>{mode === 'preview' ? t('PREVIEW campaign activity stays in this demo session.') : t('The channels you see depend on your current role and campaign.')}</Body>
      <RemoveOwnPostSheet
        open={moderationSheet?.kind === 'removeOwn'}
        canRemoveTitle={moderationSheet?.kind === 'removeOwn' ? moderationSheet.canRemoveTitle : false}
        onClose={() => setModerationSheet(null)}
        onConfirm={async (withTitle) => {
          if (moderationSheet?.kind !== 'removeOwn') return;
          const postId = moderationSheet.postId;
          const writer = captureSessionWriter(session);
          const result = await removeChannelPost(writer, { postId, withTitle });
          if (!await writer.isCurrent()) return;
          liveChannelStore.acceptConfirmedRemoval(channelID, result);
          setRemovedHere((rows) => ({ ...rows, [postId]: { removedAt: result.removedAt } }));
          if (result.titleRemovedAt) setRemovedTitleHere({ title: result.title || displayName, titleRemovedAt: result.titleRemovedAt });
          void haptics.success();
          announceModeration(m('removedNotice'), postId);
          askRights();
          if (result.titleRemovedAt) askPostingRules();
          void store.refresh();
        }}
      />
      <RemoveChannelPostSheet
        open={moderationSheet?.kind === 'removeStaff' || moderationSheet?.kind === 'removeTitle'}
        what={moderationSheet?.kind === 'removeTitle' ? 'title' : 'post'}
        postId={moderationSheet?.kind === 'removeStaff' ? moderationSheet.postId : `title:${channelID}`}
        caseThread={moderationSheet?.kind === 'removeStaff' ? moderationSheet.caseThread : Boolean(channel.caseThread)}
        canRemoveTitle={moderationSheet?.kind === 'removeStaff' ? moderationSheet.canRemoveTitle : false}
        onClose={() => setModerationSheet(null)}
        onRemove={async ({ code, reason, withTitle }) => {
          const writer = captureSessionWriter(session);
          if (moderationSheet?.kind === 'removeTitle') {
            const result = await removeChannelThreadTitle(writer, { threadId: channelID, code, reason });
            if (!await writer.isCurrent()) return;
            liveChannelStore.acceptConfirmedTitleRemoval(channelID, result);
            setRemovedTitleHere({ title: result.title, titleRemovedAt: result.titleRemovedAt });
            void haptics.success();
            announceModeration(m('topicTitle.removed'), null);
            askPostingRules();
            void store.refresh();
            return;
          }
          if (moderationSheet?.kind !== 'removeStaff') return;
          const postId = moderationSheet.postId;
          const result = await removeChannelPost(writer, { postId, code, reason, withTitle });
          if (!await writer.isCurrent()) return;
          liveChannelStore.acceptConfirmedRemoval(channelID, result);
          setRemovedHere((rows) => ({ ...rows, [postId]: { removedAt: result.removedAt } }));
          if (result.titleRemovedAt) setRemovedTitleHere({ title: result.title || displayName, titleRemovedAt: result.titleRemovedAt });
          void haptics.success();
          announceModeration(m('removedNotice'), postId);
          askRights();
          if (result.titleRemovedAt) askPostingRules();
          void store.refresh();
        }}
      />
      <ReportChannelPostSheet
        open={moderationSheet?.kind === 'report'}
        postId={moderationSheet?.kind === 'report' ? moderationSheet.postId : ''}
        caseThread={moderationSheet?.kind === 'report' ? moderationSheet.caseThread : false}
        onClose={() => setModerationSheet(null)}
        onReport={async ({ category, note }) => {
          if (moderationSheet?.kind !== 'report') return;
          const { postId } = moderationSheet;
          const writer = captureSessionWriter(session);
          const result = await reportChannelPost(writer, { postId, category, note });
          if (!await writer.isCurrent()) return;
          void haptics.success();
          announceModeration(m(result?.already ? 'reportAlready' : result?.staffReads === false ? 'reportWaits' : 'reportSent'), postId);
          askRights();
        }}
      />
      </View>
    </Screen>
  );
}

// The top of a thread whose newest window was full: earlier posts to open, the
// loading and failure states, or the start of the thread. The button keeps one
// place in the tree through its busy state, so focus stays on it.
function EarlierChannelHistory({ status, hasEarlier, started, lastLoaded, onShowEarlier }: {
  status: 'idle' | 'loading' | 'error';
  hasEarlier: boolean;
  started: boolean;
  lastLoaded: number;
  onShowEarlier: () => void;
}) {
  const theme = useTheme();
  const { language } = useNativeUi();
  const copy = conversationHistoryCopy(language);
  return (
    <View style={styles.history}>
      {status === 'error' ? <Notice>{copy.failed}</Notice> : null}
      {hasEarlier ? (
        <Button
          label={status === 'error' ? copy.tryAgain : status === 'loading' ? copy.loadingEarlier : copy.showEarlier}
          variant="secondary"
          busy={status === 'loading'}
          onPress={onShowEarlier}
        />
      ) : (
        <Text accessibilityRole="text" style={[styles.historyNote, { color: theme.mutedForeground }]}>{copy.channelStart}</Text>
      )}
      {started && status === 'idle' && lastLoaded > 0 ? (
        <Text accessibilityLiveRegion="polite" style={[styles.historyNote, { color: theme.mutedForeground }]}>{copy.loaded(lastLoaded)}</Text>
      ) : null}
    </View>
  );
}

// The title stops growing at twice its size, so a long word still fits a line
// at the largest text sizes; its icon grows with it and stays on line one.
const TITLE_TEXT_CAP = 2;

function Heading2({ name, theme }: { name: string; theme: ReturnType<typeof useTheme> }) {
  // While the pinned heading is still resolving, the content can name the
  // channel. Once its name is in the capsule, skip the duplicate.
  const echo = useScreenNameAlreadySpoken(name);
  const { fontScale } = useWindowDimensions();
  const titleScale = Math.min(fontScale, TITLE_TEXT_CAP);
  if (echo.duplicate) return null;
  return (
    <View style={styles.titleRow}>
      <Ionicons name="pricetag-outline" size={Math.round(22 * titleScale)} color={theme.mutedForeground} style={{ marginTop: Math.round(5 * titleScale) }} accessibilityElementsHidden />
      <Text
        accessibilityRole="header"
        maxFontSizeMultiplier={TITLE_TEXT_CAP}
        style={[styles.title, { color: theme.foreground }]}
      >{name}</Text>
    </View>
  );
}

// The channel's lead: its name on the first row beside the actions button,
// then the private marker and the topic. Once the name has moved to the
// capsule beside Back (#9607), the marker and topic take that first row, so the
// actions button no longer floats alone on a row of its own above them
// (record #13103, ios-member-352).
function ChannelHeaderLead({ heading, name, actions, status, topic }: {
  heading: ReactNode;
  name: string;
  actions: ReactNode;
  status: ReactNode;
  topic: ReactNode;
}) {
  const echo = useScreenNameAlreadySpoken(name);
  if (echo.duplicate) {
    return (
      <View style={[styles.headerActions, styles.headerActionsBeside]}>
        <View style={[styles.headerTitle, styles.header]}>{status}{topic}</View>
        {actions}
      </View>
    );
  }
  return (
    <>
      <View style={styles.headerActions}>
        <View style={styles.headerTitle}>{heading}</View>
        {actions}
      </View>
      {status}
      {topic}
    </>
  );
}

// The private-channel marker: the lock and its words, read as one element. It
// stays when the channel's name moves to the title row beside Back, so a
// private channel never loses the lock it showed beside `#name`.
function PrivateChannelStatus({ label, theme }: { label: string; theme: ReturnType<typeof useTheme> }) {
  const { fontScale } = useWindowDimensions();
  const glyphScale = Math.min(fontScale, TITLE_TEXT_CAP);
  return (
    <View style={styles.privateRow} accessible accessibilityRole="text" accessibilityLabel={label}>
      <Ionicons name="lock-closed" size={Math.round(16 * glyphScale)} color={theme.mutedForeground} accessibilityElementsHidden importantForAccessibility="no" />
      <Text maxFontSizeMultiplier={TITLE_TEXT_CAP} style={[styles.privateLabel, { color: theme.mutedForeground }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  keptReply: { gap: spacing.sm },
  keptReplyText: { fontSize: 16, lineHeight: 22 },
  channelContent: { gap: spacing.lg },
  header: { gap: spacing.xs },
  // A long name wraps inside the screen beside its icon instead of running
  // past the right edge; the icon stays on the first line.
  headerActions: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  headerTitle: { flex: 1, minWidth: 0 },
  // The topic beside the actions button, centred on it.
  headerActionsBeside: { alignItems: 'center' },
  channelMenu: { gap: spacing.xs },
  mentionButton: { minWidth: minimumTouchTarget, minHeight: minimumTouchTarget, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  title: { flexShrink: 1, fontSize: 26, lineHeight: 32, ...typeface.heading, letterSpacing: -0.4 },
  privateRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  privateLabel: { flexShrink: 1, fontSize: 15, lineHeight: 21, ...typeface.controlStrong },
  thread: { gap: spacing.lg },
  history: { gap: spacing.sm },
  historyNote: { fontSize: 13, lineHeight: 18, ...typeface.control, textAlign: 'center' },
  dayRow: { alignItems: 'center', paddingVertical: spacing.xs },
  dayChip: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  dayText: { fontSize: 12, lineHeight: 17, ...typeface.controlStrong },
  newDivider: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
  newLine: { flex: 1, height: 1 },
  newText: { fontSize: 11, lineHeight: 15, ...typeface.controlStrong, letterSpacing: 1.2 },
  msgRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  msgBody: { flex: 1, gap: spacing.xs },
  // At a large text size the date goes under the name; beside a Steward's label it had room for one letter a line.
  nameLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing.sm },
  author: { flexShrink: 1, fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  roleChip: { borderRadius: 5, paddingHorizontal: 6, paddingVertical: 1 },
  roleText: { fontSize: 11, lineHeight: 15, ...typeface.controlStrong, letterSpacing: 0.4 },
  time: { fontSize: 12, lineHeight: 16, flexShrink: 1 },
  attachment: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.sm, padding: spacing.sm, maxWidth: 280 },
  attachmentIcon: { width: 34, height: 34, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  attachmentName: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  attachmentMeta: { fontSize: 11, lineHeight: 15 },
  reactions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', rowGap: 0, columnGap: spacing.sm },
  reactionPicker: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingTop: spacing.xs },
  reactionChoice: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: radii.pill, minWidth: minimumTouchTarget, minHeight: minimumTouchTarget, paddingHorizontal: spacing.sm },
  threadHint: { fontSize: 12.5, lineHeight: 17, ...typeface.controlStrong },
  reportedNote: { fontSize: 13, lineHeight: 18, ...typeface.body },
  mentionChip: { fontSize: 12, lineHeight: 16, ...typeface.controlStrong },
  composer: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  input: { flex: 1, minWidth: 0, minHeight: minimumTouchTarget, fontSize: 15, paddingVertical: spacing.sm },
  send: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
});

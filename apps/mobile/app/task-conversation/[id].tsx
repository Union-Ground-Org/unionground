import { taskMessageLength } from '../../../../src/lib/shared-core/taskMessageLimit.js';
import { DemoMessageEchoes } from '../../src/components/DemoMessageEchoes';
import { SystemBButtons } from '../../src/theme/buttonSystem';
import { Ionicons } from '@expo/vector-icons';
import { randomUUID } from 'expo-crypto';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { PinnedHeaderScreen } from '../../src/components/PinnedHeader';
import { useRevealAboveKeyboard } from '../../src/components/ScreenKeyboardReveal';
import { Text, TextInput } from '../../src/components/Text';
import { Body, Button, Card, Heading, Notice, Screen, StateMessage } from '../../src/components/ui';
import { SendWarning } from '../../src/components/SendWarning';
import { UnansweredMessages } from '../../src/components/UnansweredMessages';
import { WorkflowActions } from '../../src/components/WorkflowActions';
import { useAccessibilityAnnouncementQueue } from '../../src/lib/announce';
import { connectedWorkflowApi } from '../../src/lib/connectedWorkflows';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { parseDatabaseTimestamp } from '../../src/lib/evidenceTimestamp';
import { useSessionViewerTimeZone } from '../../src/lib/useSessionViewerTimeZone';
import { useHeldScreenScope } from '../../src/lib/heldScreenScope';
import type { NativeUiKey } from '../../src/lib/nativeUiCopy';
import { withReadDeadline } from '../../src/lib/readDeadline';
import { useRequestGeneration } from '../../src/lib/useRequestGeneration';
import { isTaskConversationRefusal, loadTaskConversation, type TaskConversationSource, type TaskMessage } from '../../src/lib/taskConversationLoad';
import { sendTaskReply, taskReplyBody, TaskReplyNotSent, TaskReplyRetryMismatch, TaskReplyUnconfirmed, TASK_REPLY_LIMIT } from '../../src/lib/taskConversationReply';
import { taskDiscussionLabel } from '../../src/lib/taskDiscussions';
import { useNativeUi } from '../../src/lib/useNativeUi';
import { useLeftWords, useSentWords } from '../../src/lib/leftWords';
import { createSendKeys, sentAfter, useUnansweredMessages } from '../../src/lib/unansweredMessages';
import { captureSessionWriter, getSupabaseClient } from '../../src/services/supabase';
import { useApp } from '../../src/state/AppProvider';
import { useTheme } from '../../src/theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../../src/theme/tokens';
import { typeface } from '../../src/theme/typeface';

const projection = 'id,body,created_at,sender_id,recipient_id';

function taskConversationSource(): TaskConversationSource | null {
  const client = getSupabaseClient();
  const api = connectedWorkflowApi();
  if (!client || !api) return null;
  const participants = (userID: string) => `sender_id.eq.${userID},recipient_id.eq.${userID}`;
  return {
    context: (reference) => api.context(reference),
    messages: async ({ taskID, userID, limit }) => client.from('chapter_task_messages').select(projection).eq('task_id', taskID).or(participants(userID)).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit),
    message: async ({ taskID, userID, messageID }) => client.from('chapter_task_messages').select(projection).eq('task_id', taskID).eq('id', messageID).or(participants(userID)).maybeSingle(),
    task: async ({ taskID }) => client.from('chapter_tasks').select('id,created_by,assignee_id,task_number').eq('id', taskID).maybeSingle(),
  };
}

type TaskReplyFeedback = { kind: 'sent' | 'failed' | 'unconfirmed' | 'changed' };
const taskReplyCopy: Record<TaskReplyFeedback['kind'], NativeUiKey> = {
  sent: 'Reply sent.',
  failed: 'That message could not be sent. Your draft is still here.',
  unconfirmed: 'Your message may have been sent. Check the discussion before sending again.',
  changed: 'Your earlier reply was saved before this task changed. Send again to post this text to the task as it is now.',
};

export default function TaskConversationRoute() {
  const { catalogLabel, language } = useNativeUi();
  const { id, message } = useLocalSearchParams<{ id: string; message?: string }>();
  const { mode, session, dashboard, authorizedRoles, organizationID, confirmedMembershipScope } = useApp();
  const scope = useHeldScreenScope(mode === 'booting', [session?.user.id, id, message], [mode, organizationID, dashboard?.member.chapterID, authorizedRoles, confirmedMembershipScope]);
  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  // Record #13874, area 12: System B on a task conversation's buttons.
  return <SystemBButtons><PinnedHeaderScreen screenName={catalogLabel("Task conversation")} language={language}><TaskConversation key={scope} taskID={id} messageID={message} userID={session?.user.id} live={mode === 'authenticated'} /></PinnedHeaderScreen></SystemBButtons>;
}

function TaskConversation({ taskID, messageID, userID, live }: { taskID: string; messageID?: string; userID?: string; live: boolean }) {
  const theme = useTheme();
  const { catalogLabel, t, language, regionalFormats } = useNativeUi();
  const { session, sharedDemoVisit } = useApp();
  // #9530: message times on the reader's delivered group clock, never the device's.
  const { viewerZone } = useSessionViewerTimeZone();
  const sentAt = (value: string) => formatZoneInstant(parseDatabaseTimestamp(value), language, viewerZone, regionalFormats) ?? t('time unavailable');
  const practiceTarget = `task:${taskID}`;
  const [messages, setMessages] = useState<TaskMessage[] | null>(null);
  const [limit, setLimit] = useState(50);
  const [more, setMore] = useState(false);
  const [canReply, setCanReply] = useState(false);
  const [taskNumber, setTaskNumber] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const [stale, setStale] = useState(false);
  const [revision, setRevision] = useState(0);
  const [fresh, setFresh] = useState(false);
  // Keep the draft and its send owner above the loading/access branches. The
  // held key survives only this person's foreground check, not a real change.
  const [draft, setDraft] = useState('');
  // #15043: a refresh that ends replies or is refused keeps the typed text
  // readable and copyable, and puts it back once replies open again.
  const draftRef = useRef('');
  draftRef.current = draft;
  // `restore` is false for a text that may already be saved (its send was
  // unconfirmed or met a changed task): it stays readable to copy but never
  // goes back into the composer, where a new key would post it twice.
  const [keptDraft, setKeptDraft] = useState<{ text: string; restore: boolean } | null>(null);
  // Half-written words are here again after Back. A reply that may be saved is
  // not: it would look unsent and could be posted twice.
  const sentWords = useSentWords(draft);
  const leftText = sentWords.unsent ? draft : keptDraft?.restore && !sentWords.wasSent(keptDraft.text) ? keptDraft.text : null;
  useLeftWords<{ text: string }>(taskID ? `task:${taskID}` : null, leftText === null ? null : { text: leftText }, (left) => { setDraft(left?.text ?? ''); if (!left) setKeptDraft(null); });
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<TaskReplyFeedback | null>(null);
  // #9537: one key per reply text, kept across every Send of that text, so a
  // retry after a lost answer returns the first reply instead of posting twice.
  // Editing the text does not drop it: returning to a text whose answer was
  // lost reuses that text's key. A confirmed reply settles only its own key.
  const [operations] = useState(() => createSendKeys(randomUUID));
  // Ledger 1013: texts whose kept key was refused once because the task
  // changed. The next Send tries that key again (the task may have changed
  // back, and then the first reply is returned); a second refusal drops it.
  const mismatched = useRef(new Set<string>());
  const ownReplies = (body: string, after: string) => (messages ?? []).filter((row) => row.sender_id === userID && row.body.trim() === body && sentAfter(row.created_at, after)).length;
  const replyIntent = (body: string) => `${taskID}\n${taskReplyBody(body)}`;
  // Record 17151: a reply that was never answered waits here after the page was left.
  const lost = useUnansweredMessages<{ text: string; changed?: boolean; unseen?: number }>({
    item: taskID ? `task:${taskID}` : null, field: draft, words: sentWords,
    read: live && !error && fresh && messages !== null && keptDraft === null, writable: canReply,
    // Saved for the task as it was: the person it is for now never got it.
    arrived: (sent) => !sent.draft.changed && ownReplies(sent.body, sent.after) > (sent.draft.unseen ?? 0),
    keysOf: () => operations,
    giveBack: (sent) => {
      setDraft(sent.draft.text); setStatus({ kind: sent.refused ? 'failed' : sent.draft.changed ? 'changed' : 'unconfirmed' });
      if (sent.draft.changed) mismatched.current.add(sent.intent);
    },
    onArrived: () => { sentWords.forget(); setDraft(''); setStatus({ kind: 'sent' }); },
  });
  const field = useRef<View>(null);
  const typing = useRef(false);
  const failure = canReply && status && status.kind !== 'sent' ? t(taskReplyCopy[status.kind]) : null;
  const offersRetry = failure !== null && !sending && taskReplyBody(draft) !== null;
  const announcedStatus = useRef<TaskReplyFeedback | null>(null);
  const announceStatus = useAccessibilityAnnouncementQueue(useId());
  const statusText = status ? t(taskReplyCopy[status.kind]) : '';
  const discussionVisible = live && !error && fresh && messages !== null;
  useEffect(() => {
    // A new outcome is queued for VoiceOver and TalkBack alike, while the
    // discussion is visible; a foreground check can hide and restore it. A
    // live region on a line mounted with its words is dropped on Android
    // (A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129).
    if (!discussionVisible || !canReply || !status || status === announcedStatus.current) return;
    return announceStatus(statusText, () => { announcedStatus.current = status; });
  }, [announceStatus, canReply, discussionVisible, status, statusText]);
  const sendingNow = useRef(false);
  const refreshDiscussion = useRef<(() => Promise<void>) | null>(null);
  const sends = useRequestGeneration(taskID);
  const retireAuthoring = useCallback(() => {
    sends.invalidate(); sendingNow.current = false;
    operations.clear(); mismatched.current.clear();
    setDraft(''); setStatus(null); setSending(false);
  }, [operations, sends]);
  // A draft whose send is in flight is held aside, tied to that send's ticket:
  // its outcome decides whether it is shown as kept (#15043 follow-up).
  const statusRef = useRef<TaskReplyFeedback | null>(null);
  statusRef.current = status;
  const sendTicket = useRef<object | null>(null);
  const pendingKept = useRef<{ ticket: object; text: string } | null>(null);
  const keepDraft = useCallback(() => {
    if (!draftRef.current.trim()) return;
    if (sendingNow.current && sendTicket.current) {
      pendingKept.current = { ticket: sendTicket.current, text: draftRef.current };
      return;
    }
    const maybeSaved = statusRef.current?.kind === 'unconfirmed' || statusRef.current?.kind === 'changed';
    setKeptDraft({ text: draftRef.current, restore: !maybeSaved });
  }, []);
  const promoteKept = (ticket: object, restore: boolean) => {
    const held = pendingKept.current;
    if (!held || held.ticket !== ticket) return;
    pendingKept.current = null;
    setKeptDraft({ text: held.text, restore });
  };
  useEffect(() => {
    if (!canReply || !fresh || messages === null || keptDraft === null) return;
    // A text that may already be saved is not put back: the discussion now
    // shows whether it was.
    if (keptDraft.restore && !draftRef.current) setDraft(keptDraft.text);
    setKeptDraft(null);
  }, [canReply, fresh, messages, keptDraft]);
  const send = async () => {
    if (!live || !fresh || !canReply || sendingNow.current || taskReplyBody(draft) === null) return;
    if (sharedDemoVisit) {
      sharedDemoVisit.writeMessage(practiceTarget, draft);
      setDraft(''); setStatus(null);
      return;
    }
    const ticket = sends.begin();
    sendTicket.current = ticket;
    // Also for a send that ends at the session check, before `during` begins.
    lost.own.current = 'pressed';
    sendingNow.current = true; setSending(true); setStatus(null);
    const intent = replyIntent(draft);
    const newest = messages?.at(-1)?.created_at ?? '';
    // A repeat of a lost reply is still that one: what was known of it stays
    // known, above all that its first try was saved for another person.
    const earlier = lost.before(intent);
    const message = { body: draft.trim(), intent, key: lost.keyFor(operations, intent), after: earlier?.after ?? newest,
      draft: { text: draft, changed: mismatched.current.has(intent) || earlier?.draft.changed === true, unseen: earlier?.draft.unseen ?? 0 } };
    try {
      const client = await captureSessionWriter(session).client();
      if (!ticket.isCurrent()) {
        // Nothing was sent yet: a text held aside by a refresh is kept.
        promoteKept(ticket, true);
        return;
      }
      const reply = (key: string) => sendTaskReply((name, args) => client.rpc(name, args), taskID, draft, key);
      const refused = (error: unknown) => error instanceof TaskReplyNotSent && !(error instanceof TaskReplyRetryMismatch);
      const saved = await lost.during(message, () => sentWords.during(draft, async () => {
        try {
          return await reply(operations.keyFor(intent));
        } catch (error) {
          // A second refusal of the kept key: its first reply belongs to the
          // task as it was. Drop the key and post this text once, now.
          message.draft.changed ||= error instanceof TaskReplyRetryMismatch;
          if (!(error instanceof TaskReplyRetryMismatch) || !mismatched.current.has(intent) || !ticket.isCurrent()) throw error;
          operations.settle(intent); mismatched.current.delete(intent);
          // The first reply is saved, and the list may not show it yet: it is not
          // this one, and neither is an older one with the same words.
          message.draft.unseen = ownReplies(message.body, message.after) ? 0 : 1;
          message.key = operations.keyFor(intent); message.after = newest; message.draft.changed = false;
          return reply(message.key);
        }
      }, refused), refused);
      if (!ticket.isCurrent()) { if (pendingKept.current?.ticket === ticket) pendingKept.current = null; return; }
      operations.settle(intent); mismatched.current.delete(intent);
      setDraft(''); setStatus({ kind: 'sent' });
      // A retried reply the refresh already listed keeps its place in the
      // oldest-first list (ledger 1013); only a new reply is appended.
      setMessages((rows) => !rows ? rows
        : rows.some((row) => row.id === saved.id) ? rows.map((row) => row.id === saved.id ? saved : row) : [...rows, saved]);
    } catch (error) {
      if (!ticket.isCurrent()) {
        // Retired mid-send by a refresh that ended replies: a definite failure
        // keeps the text to put back; an unconfirmed or changed-task answer may
        // have been saved, so its text is kept to copy only.
        promoteKept(ticket, !(error instanceof TaskReplyUnconfirmed || error instanceof TaskReplyRetryMismatch));
        return;
      }
      if (error instanceof TaskReplyRetryMismatch) {
        // The first reply is stored for the task as it was. Keep the draft and
        // the key; the next Send tries the key once more before a new reply.
        mismatched.current.add(intent);
        setStatus({ kind: 'changed' });
        await refreshDiscussion.current?.();
        // Its own refresh may end replies while this send still counts as
        // in flight: the text was then held aside; keep it to copy only.
        if (!ticket.isCurrent()) promoteKept(ticket, false);
      } else if (error instanceof TaskReplyUnconfirmed) {
        setStatus({ kind: 'unconfirmed' });
        await refreshDiscussion.current?.();
        if (!ticket.isCurrent()) promoteKept(ticket, false);
      } else {
        setStatus({ kind: 'failed' });
      }
    } finally {
      if (ticket.isCurrent()) { sendingNow.current = false; setSending(false); }
    }
  };
  useEffect(() => {
    let loaded = false;
    let activeRead: symbol | null = null;
    setError(false); setStale(false);
    if (!live) { setFresh(false); return; }
    // The post-send refresh supersedes any poll that may have read before the send.
    const refresh = async () => {
      const read = Symbol();
      activeRead = read;
      try {
        const next = await withReadDeadline(loadTaskConversation(taskConversationSource(), { taskID, messageID, userID, limit }));
        if (activeRead !== read) return;
        loaded = true; setMessages(next.messages); setMore(next.more); setCanReply(next.canReply); setTaskNumber(next.taskNumber); setError(false); setStale(false); setFresh(true);
        if (!next.canReply) { keepDraft(); retireAuthoring(); }
      } catch (reason) {
        if (activeRead !== read) return;
        // A refusal clears previously loaded messages. Transient failures keep
        // them with a stale notice, or show unavailable on the first load (#8769).
        if (isTaskConversationRefusal(reason)) { keepDraft(); retireAuthoring(); }
        if (isTaskConversationRefusal(reason) || !loaded) { loaded = false; setMessages(null); setCanReply(false); setStale(false); setError(true); } else setStale(true);
      } finally {
        if (activeRead === read) activeRead = null;
      }
    };
    refreshDiscussion.current = refresh;
    void refresh();
    const timer = setInterval(() => { if (activeRead === null) void refresh(); }, 30000);
    return () => { refreshDiscussion.current = null; activeRead = null; clearInterval(timer); };
  }, [taskID, messageID, userID, live, limit, revision, retireAuthoring, keepDraft]);
  return <Screen><Heading>{catalogLabel('Task conversation')}</Heading>
    {!live ? <StateMessage loading title={t('Loading conversation')} body={t('Checking task and participant access.')} /> : error ? <><StateMessage title={t('Conversation unavailable')} body={t('The source was removed, access changed, or the request could not complete.')} /><Button label={t('Try again')} onPress={() => setRevision((value) => value + 1)} />{keptDraft ? <KeptTaskDraft text={keptDraft.text} onDismiss={() => setKeptDraft(null)} /> : <UnansweredMessages lost={lost} />}</> : !fresh || messages === null ? <StateMessage loading title={t('Loading conversation')} body={t('Checking task and participant access.')} /> : <>
      {stale ? <Notice>{t('Not updated. Showing the messages that loaded earlier; this tries again shortly.')}</Notice> : null}
      {taskNumber ? <Body muted>{taskDiscussionLabel(taskNumber, t)}</Body> : null}
      <WorkflowActions kind="task" id={taskID} />
      {messageID ? <Card><Heading level={2}>{t('Selected message')}</Heading><Body>{messages.find((row) => row.id === messageID)?.body}</Body></Card> : null}
      {more && limit < 1000 ? <Button label={t('Load earlier messages')} disabled={sending} disabledReason={t('Wait for the current action to finish.')} onPress={() => setLimit((value) => Math.min(1000, value + 50))} /> : null}
      {more && limit >= 1000 ? <Body muted>{t('Showing the newest 1,000 messages and the selected message.')}</Body> : null}
      {!messages.length ? <Body>{t('No messages in this task conversation.')}</Body> : messages.map((row) => <Card key={row.id}><Body muted>{row.sender_id === userID ? t('You') : t('Task participant')} · {sentAt(row.created_at)}</Body><Body>{row.body}</Body><WorkflowActions kind="task_message" id={row.id} /></Card>)}
      <DemoMessageEchoes messages={sharedDemoVisit?.messages.get(practiceTarget)} />
      {!canReply && keptDraft ? <KeptTaskDraft text={keptDraft.text} onDismiss={() => setKeptDraft(null)} /> : null}
      <SendWarning lost={lost} shown={failure} busy={sending} off={keptDraft !== null} linked={Boolean(messageID)} field={field} typing={typing}>
        {failure ? <Text accessibilityRole="alert" style={{ color: theme.destructive }}>{failure}</Text> : null}
        {offersRetry ? <View style={styles.choices}>
          <Button label={t('Retry')} variant="secondary" onPress={() => { void send(); }} />
          <Button label={t('Discard')} variant="quiet" onPress={() => { sentWords.forget(); lost.discard(); operations.settle(replyIntent(draft)); setDraft(''); setStatus(null); }} />
        </View> : null}
      </SendWarning>
      {canReply ? <TaskReplyComposer draft={draft} sending={sending} sent={status?.kind === 'sent' ? statusText : null} onDraft={(value) => { if (!value.trim()) { sentWords.forget(); lost.discard(); } setDraft(value); if (status?.kind === 'sent' || status?.kind === 'unconfirmed') setStatus(null); }} onSend={() => { void send(); }} field={field} typing={typing} /> : null}
    </>}
  </Screen>;
}

// BUG-UG-NATIVE-IOS-TASK-DISCUSSION-HAS-NO-REPLY-FIELD-20261117:
// the task's creator and its assignee answer each other here, after
// the newest message, as the website's task conversation does. The field and
// Send button are one block that the page lifts above the keyboard while the
// field has focus (ScreenKeyboardReveal, as required). A failed send
// keeps the draft. Every word of it follows the member's language (#9090).
function KeptTaskDraft({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  const { t } = useNativeUi();
  const theme = useTheme();
  return <View style={styles.keptDraft} testID="task-kept-draft">
    <Notice>{t('You can no longer write in this conversation. Your text is kept.')}</Notice>
    <Text selectable style={[styles.keptDraftText, { color: theme.foreground }]}>{text}</Text>
    <Button variant="secondary" label={t('Dismiss')} onPress={onDismiss} />
  </View>;
}

function TaskReplyComposer({ draft, sending, sent, onDraft, onSend, field, typing }: { draft: string; sending: boolean; sent: string | null; onDraft: (value: string) => void; onSend: () => void; field: RefObject<View | null>; typing: RefObject<boolean> }) {
  const theme = useTheme();
  const { t, locale } = useNativeUi();
  const keyboardReveal = useRevealAboveKeyboard();
  const count = taskMessageLength(draft);
  const reason = !count ? t('Write a message before sending.') : count > TASK_REPLY_LIMIT ? t('Shorten this text to 2,000 characters or fewer.') : undefined;
  const ready = !reason && !sending;
  return <View ref={field} collapsable={false} style={styles.dock}>
    <View style={[styles.composer, { backgroundColor: theme.input, borderColor: theme.border }]}>
      <TextInput
        accessibilityLabel={t('Reply in this task')}
        multiline
        accessibilityHint={reason}
        editable={!sending}
        keyboardAppearance={theme.appearance}
        selectionColor={theme.primary}
        value={draft}
        onChangeText={onDraft}
        onFocus={() => { typing.current = true; keyboardReveal.reveal(field.current); }}
        onBlur={() => { typing.current = false; keyboardReveal.release(field.current); }}
        placeholder={t('Write a private update about this task…')}
        placeholderTextColor={theme.quietForeground}
        style={[styles.input, { color: theme.foreground }]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={sending ? t('Sending message') : t('Send message')}
        accessibilityHint={reason}
        accessibilityState={{ disabled: !ready, busy: sending }}
        disabled={!ready}
        onPress={onSend}
        style={({ pressed }) => [styles.send, { backgroundColor: ready ? theme.primary : theme.muted, opacity: pressed && ready ? 0.82 : 1 }]}
      >
        <Ionicons name="arrow-up" size={22} color={ready ? theme.primaryForeground : theme.mutedForeground} />
      </Pressable>
    </View>
    <Text style={[styles.counter, { color: theme.mutedForeground }]}>{count.toLocaleString(locale)}/{TASK_REPLY_LIMIT.toLocaleString(locale)}</Text>
    {reason ? <Text accessibilityRole={count ? 'alert' : undefined} style={{ color: count ? theme.destructive : theme.mutedForeground }}>{reason}</Text> : null}
    {sent ? <Text style={{ color: theme.mutedForeground }}>{sent}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  keptDraft: { gap: spacing.sm },
  keptDraftText: { fontSize: 16, lineHeight: 22 },
  dock: { gap: spacing.xs },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  composer: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'flex-end', borderWidth: 1, borderRadius: 24, paddingLeft: spacing.md, paddingRight: 2, paddingVertical: 2 },
  input: { flex: 1, minHeight: minimumTouchTarget - 4, maxHeight: 120, paddingVertical: 10, fontSize: 16, lineHeight: 22, textAlignVertical: 'center' },
  send: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  counter: { alignSelf: 'flex-end', fontSize: 11, lineHeight: 15, ...typeface.control },
});

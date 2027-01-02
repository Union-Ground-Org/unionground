import { taskMessageLength } from '../../../../src/lib/shared-core/taskMessageLimit.js';
import { isDemoPractice } from '../lib/demoPracticeAnswer';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused, useRouter } from 'expo-router';
import { PlanTools, StewardActionPlanner } from '../components/StewardActionPlanner';
import { useMemberSwitchRead } from '../services/memberSwitches';
import { useStewardPlan } from './useStewardPlan';
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, Pressable, StyleSheet, useWindowDimensions, View, type ScrollView } from 'react-native';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { AttachmentPanel } from '../components/AttachmentPanel';
import { BottomSheet } from '../components/BottomSheet';
import { useRevealAboveKeyboard } from '../components/ScreenKeyboardReveal';
import type { PinnedHeaderMore } from '../components/PinnedHeader';
import type { MoreChoice as AddChoice } from '../lib/moreMenu';
import { usePinnedHeaderChrome } from '../components/pinnedHeaderContext';
import { TaskFieldSheets, type TaskRowField, type TaskRowValues } from '../components/TaskFieldSheets';
import { Text, TextInput } from '../components/Text';
import { SavedWorkWaiting } from '../components/SavedWorkCheckFailed';
import { Body, Button, Card, Heading, Notice, Screen, StateMessage } from '../components/ui';
import { WorkflowActions } from '../components/WorkflowActions';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { AppCoverContext } from '../lib/appCover';
import { deviceCalendarDay, parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { withReadDeadline } from '../lib/readDeadline';
import { chapterBudgetCopy } from '../lib/chapterBudgetCopy';
import { dropRetainedDraft, retainedDraftKey, retainedWordsWait } from '../lib/resumeDraftHolder';
import { useWordsDropped } from '../lib/rolesHeld';
import { defineRetainedSurface, useRetainedDraft, type Held } from '../lib/retainedDraft';
import { taskActivityLabel, taskPriorityLabels, taskStatusLabels } from '../lib/taskLabels';
import { useBusinessOperation, useBusinessRequestOwner, useBusinessRequests, useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { SHEET_GONE_LIMIT_MS, useNotShown } from '../lib/useSheetTurn';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { announceWorkChanged } from '../lib/workChanged';
import { loadTaskAssigneeIDs, loadTaskAssignees, saveTaskRowField, taskEditFailure } from '../services/taskEditing';
import { addTaskComment, loadTaskScreen, taskChecklist, toggleTaskChecklistItem, TASK_COMMENT_LIMIT, TASK_COMMENT_MAX, type TaskScreenData, type TaskScreenTask } from '../services/taskScreen';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { NativeTaskArchiveAction } from './NativeTaskArchive';
import { useTaskDocumentHandoff } from './TaskDocumentHandoffProvider';
import { LazyShareItemSheet, useShareItems } from './conversationItems/ShareItemAction';

// REQ-UNIONGROUND-PHONE-TASK-SCREEN-FIELDS-AS-ROWS-20261209, #13580:
// a task opens on its own screen, a line saying
// its kind and where it belongs, the title, a status chip, then Assignee, Due
// and Priority as rows that each open the shared sheet (TaskFieldSheets, as
// the Work list's rows do, #13178); below them the description, the checklist
// with its count, the activity as a dated timeline and the comments, with the
// comment field at the bottom. More holds Remind me and Message about this,
// the attachments and Archive, each only where the person may use them.
// Cases keep their own screen. A person who may not change the task (W13)
// reads every field as plain text and sees no comment field.
//
// Through a session check (the app returning to the foreground: AppProvider
// clears its protected state and boots, so `staff` is false for a moment) the
// screen stays mounted and hides what it must, but nothing typed or picked is
// lost: the unsent comment waits in the retained-draft holder for the same
// person, chapter and task, and a picked file waits in the task document
// handoff that the route mounts above this screen (app/task/[id].tsx), as the
// Chapter tasks route does for its cards.

const STAFF_ROLES = new Set(['steward', 'coordinator', 'advisor', 'admin', 'vp']);
// The unsent comment's place in the retained-draft holder (TaskCommentComposer).
const taskCommentSurface = defineRetainedSurface<Held<{ body: string }>>('task-comment');
/** Whether a typed comment that was not saved went with a role, a place or the task while its page was open (#16739). */
export const useTaskCommentDropped = (userID: string | null, taskID: string): boolean =>
  useWordsDropped(JSON.stringify([userID, taskID]), () => Number(retainedWordsWait(taskCommentSurface, (item, kept) => item === taskID && kept.value.body.trim() !== '')));
const COMMENT_RETRY_REFUSED = 'retry-refused';

type Load = { status: 'loading' } | { status: 'failed' } | { status: 'gone' } | { status: 'ready'; data: TaskScreenData };
type ReadState = 'reading' | 'failed' | 'read';

// Compares two database timestamps at full PostgreSQL microsecond precision
// (#14464): Date.getTime() truncates to milliseconds, so sub-millisecond
// digits break ties when two versions share a millisecond.
function compareDatabaseTimestamps(a: string, b: string): number | null {
  const aDate = parseDatabaseTimestamp(a);
  const bDate = parseDatabaseTimestamp(b);
  if (!aDate || !bDate) return null;
  const msDiff = aDate.getTime() - bDate.getTime();
  if (msDiff !== 0) return msDiff;
  const subMs = (value: string): number => {
    const match = /\.(\d+)/.exec(value);
    return match ? Number((match[1] ?? '').slice(3, 6).padEnd(3, '0')) : 0;
  };
  return subMs(a) - subMs(b);
}

// The task one read returned, or the one already shown when that is newer: a
// read that started before a checklist tick landed must not put the tick back.
function newerTask(shown: TaskScreenTask, read: TaskScreenTask): TaskScreenTask {
  const order = compareDatabaseTimestamps(shown.updatedAt, read.updatedAt);
  return order !== null && order > 0 ? shown : read;
}

// #17129: what the header shows for More until the task was read (PinnedHeaderMore).
const MORE_WHILE_READING: PinnedHeaderMore = { reading: true };

type TaskScreenProps = { taskID: string; commentDropped?: boolean; onTitle: (title: string | null) => void; onMore: (more: PinnedHeaderMore | null) => void };

export function TaskScreenContent({ taskID, commentDropped, onTitle, onMore }: TaskScreenProps) {
  const owner = useBusinessRequestOwner();
  // A confirmed task/person/workspace change retires both displayed data and
  // pending continuations. The shared owner preserves a same-person session check.
  return <TaskScreenBody key={JSON.stringify([owner.person, owner.workspace, taskID])} taskID={taskID} commentDropped={commentDropped} onTitle={onTitle} onMore={onMore} />;
}

function TaskScreenBody({ taskID, commentDropped = false, onTitle, onMore }: TaskScreenProps) {
  const theme = useTheme();
  const router = useRouter();
  const { t, language, regionalFormats, locale } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const app = useApp();
  const { mode, session, sessionRestricted, chapterRoles = [], organizationRoles = [], organizationID, chapterMemberships, dashboard, sampleHat } = app;
  const appRef = useRef(app);
  appRef.current = app;
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, taskID);
  const membership = chapterMemberships.find((entry) => entry.selected);
  // The same test the Chapter tasks list uses before it offers a row's sheets.
  const staff = mode === 'authenticated' && !sessionRestricted
    && Boolean(session?.user.id && membership?.chapterID && membership.chapterID === dashboard?.member.chapterID
      && organizationID && membership.organizationID === organizationID)
    && [...chapterRoles, ...organizationRoles].some((value) => STAFF_ROLES.has(value));
  const canArchive = staff && !sampleHat;

  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  // How the latest read of the task went: in flight, failed, or read. An
  // unconfirmed comment is posted again only after a read that succeeded
  // (TaskCommentComposer). A failed read again keeps the task shown.
  const [lastRead, setLastRead] = useState<ReadState>('reading');
  const [checklistSaved, setChecklistSaved] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const latestTask = useRef<TaskScreenTask | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    let current = true;
    const ticket = requests.capture();
    // Bounded, so a stalled request ends in the failed state and its Try again.
    withReadDeadline(loadTaskScreen(writer, taskID)).then((data) => {
      if (!current || !alive.current || !ticket.isCurrent()) return;
      const task = data ? latestTask.current ? newerTask(latestTask.current, data.task) : data.task : null;
      const older = Boolean(data && task !== data.task);
      latestTask.current = task;
      setLoad(data && task ? { status: 'ready', data: { ...data, task } } : { status: 'gone' });
      setRefreshFailed(older);
      setLastRead(older ? 'failed' : 'read');
    }, (error: unknown) => {
      if (!current || !alive.current || !ticket.isCurrent()) return;
      // A read the server refuses means the task is not this person's to see now.
      const denied = taskEditFailure(error) === 'not_allowed';
      if (denied) latestTask.current = null;
      setLoad((previous) => denied ? { status: 'gone' } : previous.status === 'ready' ? previous : { status: 'failed' });
      setRefreshFailed(!denied);
      setLastRead('failed');
    });
    return () => { current = false; };
  }, [writer, taskID, revision, requests]);
  // Marks the read in flight in the same update that asks for it, so nothing
  // between the two can take the previous read as the new one.
  const reload = useCallback(() => { setLastRead('reading'); setRevision((value) => value + 1); }, []);
  // A task that is gone or out of reach takes its unsent comment with it.
  useEffect(() => {
    if (load.status === 'gone') dropRetainedDraft(retainedDraftKey(appRef.current, taskCommentSurface, taskID, 'chapter'));
  }, [load.status, taskID]);

  // Attachments: the route's task document handoff keeps the panel open and a
  // picked file through a session check; without it (a person the Chapter
  // tasks feature is not open to) the panel is the screen's own.
  const handoff = useTaskDocumentHandoff();
  const [localAttachmentsOpen, setLocalAttachmentsOpen] = useState(false);
  const attachmentsOpen = handoff.active ? handoff.openTaskIDs.includes(taskID) : localAttachmentsOpen;
  const setAttachmentsOpen = (open: boolean) => { if (handoff.active) handoff.store.setOpen(taskID, open); else setLocalAttachmentsOpen(open); };
  const shownTaskID = load.status === 'ready' ? load.data.task.id : null;
  const settledRead = load.status === 'ready' || load.status === 'gone';
  useEffect(() => {
    // Only the task this screen read may take a picked file.
    if (handoff.active && settledRead) handoff.store.authorizeTasks(shownTaskID ? [shownTaskID] : []);
  }, [handoff.active, handoff.store, settledRead, shownTaskID]);
  const pendingFile = handoff.pending?.taskID === taskID ? handoff.pending : null;
  // Ledger 1535 (device look): the attachments open right under the field
  // rows, and choosing them from More brings them into view and moves the
  // screen reader to their heading, so the choice visibly does something.
  const scrollRef = useRef<ScrollView | null>(null);
  const attachmentsHeading = useRef<Text>(null);
  const attachmentsY = useRef<number | null>(null);
  // The pushed screen's header floats over the top of the page, so the
  // section is scrolled to just below it, not under it.
  const headerInset = usePinnedHeaderChrome()?.contentInset ?? 0;
  const headerInsetRef = useRef(headerInset);
  headerInsetRef.current = headerInset;
  // A reveal waits for two things (#13754): the More sheet's modal to
  // be gone, since the screen reader cannot reach the page while it closes,
  // and the section to report where it is, which may come later than a frame.
  const reveal = useRef({ pending: false, sheetClosed: false });
  const runReveal = () => {
    const state = reveal.current;
    if (!state.pending || !state.sheetClosed || attachmentsY.current === null) return;
    state.pending = false;
    scrollRef.current?.scrollTo({ y: Math.max(0, attachmentsY.current - headerInsetRef.current - spacing.sm), animated: false });
    if (attachmentsHeading.current) AccessibilityInfo.sendAccessibilityEvent(attachmentsHeading.current, 'focus');
  };

  const data = load.status === 'ready' ? load.data : null;
  const task = data?.task ?? null;
  latestTask.current = task;
  const patchTask = (patch: Partial<TaskScreenTask>) => setLoad((previous) => {
    if (previous.status !== 'ready') return previous;
    if (patch.updatedAt !== undefined) {
      const order = compareDatabaseTimestamps(previous.data.task.updatedAt, patch.updatedAt);
      if ((order !== null && order > 0) || (order === null && parseDatabaseTimestamp(previous.data.task.updatedAt) !== null)) return previous;
    }
    return { status: 'ready', data: { ...previous.data, task: { ...previous.data.task, ...patch } } };
  });
  // A whole task a write answered with (a checklist tick) replaces the shown
  // one only when it is not older, as reads do: a late answer never puts back
  // a field value a newer read already showed (ledger 1535, #13716).
  const acceptTask = (next: TaskScreenTask) => {
    latestTask.current = latestTask.current ? newerTask(latestTask.current, next) : next;
    setLoad((previous) => previous.status === 'ready' ? { status: 'ready', data: { ...previous.data, task: newerTask(previous.data.task, next) } } : previous);
    setChecklistSaved(true);
    reload();
  };
  const denyTask = () => { requests.invalidate(); latestTask.current = null; setLoad({ status: 'gone' }); };

  // The header's title and More belong to the task once it is read.
  useEffect(() => { onTitle(task?.title ?? null); }, [onTitle, task?.title]);
  const [moreOpen, setMoreOpen] = useState(false);
  // On an ordinary phone More also holds what may be added from here.
  const [addChoices, setAddChoices] = useState<readonly AddChoice[]>([]);
  // iPhone refuses a sheet that opens while this one is still closing, so a
  // choice that opens another one runs once this one is gone.
  const afterMore = useRef<(() => void) | null>(null);
  const handedOverAt = useRef(-Infinity);
  // One choice each time: the menu can still be touched while it slides away.
  const leaveMore = (next: () => void) => { if (moreOpen) { afterMore.current = next; setMoreOpen(false); } };
  const [actionsOpen, setActionsOpen] = useState(false);
  // #14123: Share in a conversation,
  // from More, names this task in a conversation the person may write in.
  const sharing = useShareItems();
  const [shareOpen, setShareOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);
  // #16015: a sheet that never comes up is said, and its choice works again.
  const focused = useIsFocused();
  const asked = moreOpen ? 'more' : actionsOpen ? 'actions' : shareOpen ? 'share' : null;
  const waitingFor = useRef<typeof asked>(null);
  // The ref guards even an earlier press handler. The header also needs to
  // redraw when the chosen sheet reports, while it is still open.
  const [openingChoice, setOpeningChoice] = useState<'actions' | 'share' | null>(null);
  useLayoutEffect(() => {
    waitingFor.current = asked;
    setOpeningChoice(asked === 'more' ? null : asked);
    if (!asked) handedOverAt.current = -Infinity;
  }, [asked]);
  const sheetShown = useNotShown(asked, (key) => {
    setMoreOpen(false); setActionsOpen(false); setShareOpen(false); setArchiving(false);
    const label = t(key === 'more' ? 'More options' : key === 'actions' ? 'Remind me and other actions' : 'Share in a conversation');
    Alert.alert(t('“{label}” did not open', { label }), t('Open the menu and try again.'), [{ text: t('OK') }]);
  }, focused);
  // A restored Actions window can report even when another sheet is due.
  const shown = useCallback((key: NonNullable<typeof asked>) => {
    if (waitingFor.current !== key) return;
    waitingFor.current = null;
    setOpeningChoice(null);
    sheetShown();
  }, [sheetShown]);
  const actionsShown = useCallback(() => shown('actions'), [shown]);
  const shareShown = useCallback(() => shown('share'), [shown]);
  const compass = useMemberSwitchRead('features.ai_assistant.enabled', true);
  const planner = useStewardPlan(language, {
    enabled: compass && Boolean(task && staff), active: focused, source: task, tasks: task ? [task] : [],
  });
  const showMore = Boolean(task) && mode === 'authenticated' && !planner.open;
  const reading = load.status === 'loading' || (Boolean(task) && mode === 'booting');
  const covered = useContext(AppCoverContext) !== 'none';
  const announceOpening = useAccessibilityAnnouncementQueue(`task-more:${useId()}`);
  const announcement = openingChoice && showMore && focused && !covered
    ? `${t('Opening…')} ${t(openingChoice === 'actions' ? 'Remind me and other actions' : 'Share in a conversation')}`
    : null;
  useEffect(() => {
    if (announcement) return announceOpening(announcement);
  }, [announcement, announceOpening]);
  useEffect(() => {
    onMore(showMore ? { busy: openingChoice !== null, onPress: (add = []) => {
      // Keep the original four-second wait until the choice reports or fails.
      // Once shown, a session check can hide Actions without closing it.
      if (waitingFor.current === 'actions' || waitingFor.current === 'share') return;
      if (performance.now() - handedOverAt.current < SHEET_GONE_LIMIT_MS) return;
      setActionsOpen(false);
      setShareOpen(false);
      // Reopening cancels the sheet's handoff. Its next close is a new choice.
      afterMore.current = null;
      reveal.current.pending = false;
      setAddChoices(add);
      setMoreOpen(true);
    } } : reading ? MORE_WHILE_READING : null);
  }, [onMore, showMore, reading, openingChoice]);
  useEffect(() => () => onMore(null), [onMore]);

  const erased = commentDropped ? <Card><Notice fitWords accessibilityRole="alert">{chapterBudgetCopy(language).discardBody}</Notice></Card> : null;
  if (load.status === 'loading') return <Screen>{erased}<StateMessage loading title={t('Loading task…')} body={t('Reading the task, its activity and its comments.')} /></Screen>;
  if (load.status === 'gone') return <Screen>{erased}<StateMessage title={t('This task is no longer available.')} body={t('It may have been archived, or you may no longer have access to it.')} /></Screen>;
  if (load.status === 'failed' || !data || !task) {
    return <Screen>{erased}<StateMessage title={t('The task could not be loaded.')} body={t('Check your connection and try again.')} />
      <Button label={t('Try again')} onPress={() => { setLoad({ status: 'loading' }); reload(); }} /></Screen>;
  }

  const nameOf = (id: string | null) => (id ? data.names.get(id) : undefined) ?? t('Someone in the campaign');
  const when = (value: string) => formatZoneInstant(parseDatabaseTimestamp(value), language, viewerZone, regionalFormats) ?? t('time unavailable');
  const kindLine = [task.number !== null ? t('Task {number}', { number: task.number.toLocaleString(locale) }) : t('Task'), task.workstream].filter(Boolean).join(' · ');
  if (planner.open) return <StewardActionPlanner planner={planner} fromTasks />;
  const checklist = taskChecklist(task.description);
  const descriptionText = task.description.split('\n').filter((_, index) => !checklist.items.some((item) => item.index === index)).join('\n').trim();
  const rowValues: TaskRowValues & { id: string; title: string; updatedAt: string } = { id: task.id, title: task.title, status: task.status, priority: task.priority, assignee: task.assignee, dueDate: task.dueDate, updatedAt: task.updatedAt };

  return <Screen scrollRef={scrollRef}>
    {erased}
    <Text style={[styles.kind, { color: theme.mutedForeground }]}>{kindLine}</Text>
    <Heading>{task.title}</Heading>
    <PlanTools planner={planner} detail />
    <TaskFieldSheets
      layout="rows"
      readOnly={!staff}
      task={rowValues}
      t={t}
      statusText={(value) => t(taskStatusLabels.get(value) ?? 'Status unavailable')}
      priorityText={(value) => t(taskPriorityLabels.get(value) ?? 'Priority unavailable')}
      dueText={(value) => deviceCalendarDay(value, locale) ?? t('No due date')}
      write={(field: TaskRowField, value, expectedUpdatedAt) => saveTaskRowField(writer, task.id, field, value, expectedUpdatedAt ?? task.updatedAt)}
      loadPeople={async () => {
        const [people, assigned] = await Promise.all([loadTaskAssignees(writer), loadTaskAssigneeIDs(writer, task.id)]);
        return { people, assigned };
      }}
      onSaved={(patch) => { setChecklistSaved(false); patchTask(patch); reload(); announceWorkChanged(); }}
      onStale={reload}
      staleReloadState={lastRead}
    />
    {attachmentsOpen ? <View style={styles.section} testID="task-attachments" onLayout={(event) => { attachmentsY.current = event.nativeEvent.layout.y; runReveal(); }}>
      <Text ref={attachmentsHeading} accessibilityRole="header" style={[styles.sectionTitle, { color: theme.foreground }]}>{t('Attachments')}</Text>
      <AttachmentPanel target={{ kind: 'task', id: task.id }} canWrite={staff} onChanged={reload}
        documentHandoff={handoff.active ? {
          picking: pendingFile !== null,
          kind: pendingFile?.kind ?? 'document',
          producerPhase: pendingFile?.producerPhase ?? null,
          failure: handoff.failure?.taskID === task.id ? handoff.failure : null,
          scan: () => handoff.scan(task.id),
          candidate: pendingFile?.candidate ?? null,
          converted: pendingFile?.converted ?? false,
          choose: () => handoff.choose(task.id),
          take: (candidate) => handoff.store.take(task.id, candidate),
          discard: () => handoff.store.discard(task.id),
          // #13716: a staged file waits here through a session check.
          holdStaged: (held) => held.selection.targetKey === `task:${task.id}` && handoff.store.hold(task.id, held.selection.candidate, held),
          restoreStaged: () => handoff.store.restore(task.id),
          heldStaged: handoff.heldTaskIDs.includes(task.id),
        } : undefined}
      />
      <Button label={t('Hide attachments')} variant="secondary" onPress={() => setAttachmentsOpen(false)} />
    </View> : null}
    {descriptionText ? <Body>{descriptionText}</Body> : null}
    {checklist.total > 0 ? <TaskChecklist task={task} staff={staff} onStart={() => setChecklistSaved(false)} onTask={acceptTask} onStale={reload} onDenied={denyTask} /> : null}
    {checklistSaved ? <Notice tone={refreshFailed ? 'bad' : 'good'}>{t(refreshFailed ? 'The change was saved, but the view could not refresh. Tap Refresh to try again.' : 'Saved')}</Notice>
      : refreshFailed ? <Notice>{t('The task could not be loaded.')}</Notice> : null}
    {refreshFailed ? <Button label={t('Refresh')} busy={lastRead === 'reading'} disabled={lastRead === 'reading'} onPress={reload} /> : null}
    <TaskActivity entries={data.activity} nameOf={nameOf} when={when} />
    <TaskComments comments={data.comments} olderComments={data.olderComments} nameOf={nameOf} when={when} />
    {staff ? <TaskCommentComposer taskID={task.id} lastRead={lastRead} onPosted={reload} /> : null}
    <WorkflowActions kind="task" id={task.id} recordTitle={task.title} visible={actionsOpen} onVisibleChange={setActionsOpen} onShown={actionsShown} onTaskChanged={reload} />
    <BottomSheet open={moreOpen} title={t('More options')} onClose={() => { setMoreOpen(false); setArchiving(false); }}
      onShown={() => shown('more')} onClosed={() => {
        reveal.current.sheetClosed = true; runReveal();
        const next = afterMore.current; afterMore.current = null;
        if (next) { handedOverAt.current = performance.now(); next(); }
      }} testID="task-more-sheet">
      <View style={styles.sheetBody}>
        {archiving ? <NativeTaskArchiveAction id={task.id} title={task.title} onArchived={() => { setMoreOpen(false); router.back(); }} /> : <>
          {addChoices.map((choice) => <MoreChoice key={choice.label} icon={choice.icon ?? 'add'} label={choice.label} onPress={() => leaveMore(choice.run)} />)}
          <MoreChoice icon="notifications-outline" label={t('Remind me and other actions')} onPress={() => leaveMore(() => setActionsOpen(true))} />
          {sharing.offered ? <MoreChoice icon="share-outline" label={t('Share in a conversation')} onPress={() => leaveMore(() => setShareOpen(true))} /> : null}
          <MoreChoice icon="attach-outline" label={t('Attachments')} onPress={() => {
            if (!moreOpen) return;
            if (!attachmentsOpen) attachmentsY.current = null;
            reveal.current = { pending: true, sheetClosed: false };
            setMoreOpen(false);
            setAttachmentsOpen(true);
          }} />
          {canArchive ? <MoreChoice icon="archive-outline" label={t('Archive task')} onPress={() => { if (moreOpen) setArchiving(true); }} /> : null}
        </>}
      </View>
    </BottomSheet>
    {shareOpen ? <LazyShareItemSheet key={`${sharing.scopeKey}:task:${task.id}`} kind="task" id={task.id} onClose={() => setShareOpen(false)} onShown={shareShown} /> : null}
  </Screen>;
}

// The icon grows with the person's text size (to twice), so it stays in
// proportion to its label at the largest sizes (ledger 1535, device look).
const MORE_ICON_SIZE = 20;
const MORE_ICON_SCALE_CAP = 2;

function MoreChoice({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const iconSize = Math.round(MORE_ICON_SIZE * Math.min(Math.max(fontScale, 1), MORE_ICON_SCALE_CAP));
  // From twice the usual text size the icon sits above its label, so the
  // label keeps the row's whole width and never breaks inside a word.
  const stacked = fontScale >= MORE_ICON_SCALE_CAP;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => [styles.choice, stacked && styles.choiceStacked, { borderColor: theme.border, backgroundColor: pressed ? theme.muted : theme.popover }]}>
    <Ionicons name={icon} size={iconSize} color={theme.foreground} accessibilityElementsHidden importantForAccessibility="no" />
    <Text style={[styles.choiceText, { color: theme.foreground }]}>{label}</Text>
  </Pressable>;
}

// The checklist is the description's "- [ ]" lines, as on the website. A tick
// writes the description back with the task's last-read version: a task
// changed elsewhere is refused, says so and reads the task again.
function TaskChecklist({ task, staff, onStart, onTask, onStale, onDenied }: { task: TaskScreenTask; staff: boolean; onStart: () => void; onTask: (task: TaskScreenTask) => void; onStale: () => void; onDenied: () => void }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, task.id);
  const [busyLine, setBusyLine] = useState<number | null>(null);
  const [operate] = useBusinessOperation<number | null>(setBusyLine, null);
  const [failure, setFailure] = useState<string | null>(null);
  const { items, done, total } = taskChecklist(task.description);
  async function toggle(index: number) {
    // One tick at a time: a tap while another line saves is ignored (the
    // saving line says busy), rather than drawing every line as disabled.
    if (!staff) return;
    await operate(index, async () => {
      const ticket = requests.capture();
      setFailure(null);
      onStart();
      try {
        const next = await toggleTaskChecklistItem(writer, task, index);
        if (!ticket.isCurrent()) return;
        onTask(next);
      } catch (error) {
        if (!ticket.isCurrent()) return;
        const reason = taskEditFailure(error);
        if (reason === 'not_allowed') { onDenied(); return; }
        setFailure(reason === 'changed' ? t('This task changed elsewhere. Read it again before retrying.') : t('The change could not be saved. Try again.'));
        if (reason === 'changed') onStale();
      }
    });
  }
  return <View style={styles.section} testID="task-checklist">
    <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.foreground }]}>{t('Checklist, {done} of {total} done', { done, total })}</Text>
    {items.map((item) => {
      const label = item.text || t('Checklist item');
      const mark = <Ionicons name={item.checked ? 'checkbox' : 'square-outline'} size={22} color={item.checked ? theme.primary : theme.mutedForeground} accessibilityElementsHidden importantForAccessibility="no" />;
      const words = <Text style={[styles.itemText, { color: item.checked ? theme.mutedForeground : theme.foreground }]}>{label}</Text>;
      if (!staff) return <View key={item.index} accessible accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked: item.checked, disabled: true }} style={styles.item}>{mark}{words}</View>;
      return <Pressable key={item.index} accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked: item.checked, busy: busyLine === item.index }}
        onPress={() => { void toggle(item.index); }} style={({ pressed }) => [styles.item, { opacity: pressed ? 0.7 : 1 }]}>{mark}{words}</Pressable>;
    })}
    {failure ? <Text accessibilityRole="alert" style={{ color: theme.destructive }}>{failure}</Text> : null}
  </View>;
}

function TaskActivity({ entries, nameOf, when }: { entries: TaskScreenData['activity']; nameOf: (id: string | null) => string; when: (value: string) => string }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  return <View style={styles.section} testID="task-activity">
    <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.foreground }]}>{t('Activity')}</Text>
    {entries.length === 0 ? <Body muted>{t('Nothing has happened on this task yet.')}</Body> : entries.map((entry) => (
      <View key={entry.id} accessible style={[styles.timeline, { borderColor: theme.border }]}>
        <Text style={[styles.timelineText, { color: theme.foreground }]}>{t('{what}, by {who}', { who: nameOf(entry.actorId), what: t(taskActivityLabel(entry.action)) })}</Text>
        <Text style={[styles.timelineWhen, { color: theme.mutedForeground }]}>{when(entry.at)}</Text>
      </View>
    ))}
  </View>;
}

function TaskComments({ comments, olderComments, nameOf, when }: { comments: TaskScreenData['comments']; olderComments: boolean; nameOf: (id: string | null) => string; when: (value: string) => string }) {
  const theme = useTheme();
  const { t, locale } = useNativeUi();
  return <View style={styles.section} testID="task-comments">
    <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.foreground }]}>{t('Comments')}</Text>
    {olderComments ? <Body muted>{t('Only the newest {count} comments are shown here. Older comments are on the website.', { count: TASK_COMMENT_LIMIT.toLocaleString(locale) })}</Body> : null}
    {comments.length === 0 ? <Body muted>{t('No comments yet.')}</Body> : comments.map((comment) => (
      <View key={comment.id} accessible style={[styles.comment, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={[styles.commentWho, { color: theme.foreground }]}>{nameOf(comment.authorId)}</Text>
        <Text style={[styles.timelineWhen, { color: theme.mutedForeground }]}>{when(comment.at)}</Text>
        <Text style={[styles.commentBody, { color: theme.foreground }]}>{comment.body}</Text>
      </View>
    ))}
  </View>;
}

// The comment field sits at the bottom, lifted above the keyboard while it has
// focus. The unsent comment and the outcome of its last post wait in the
// retained-draft holder (src/lib/retainedDraft.ts), keyed by the person, their
// chapter and roles, and the task, so a session check that hides the field for
// a moment gives it back; another person, chapter or hat starts empty. A
// comment is a new row with no key, so only the session writer's own refusal
// before sending (WriterSessionChanged) is known not to have posted: it keeps
// its text and offers Retry. Anything else (no answer, or any answer from the
// server) may have posted: the comment stays locked as unconfirmed, the task
// is read again first, and only Post again or Discard moves on, as the case
// note does (StewardCaseNoteCard).

function TaskCommentComposer({ taskID, lastRead, onPosted }: { taskID: string; lastRead: ReadState; onPosted: () => void }) {
  const theme = useTheme();
  const { t, locale } = useNativeUi();
  const writer = useBusinessWriter();
  const keyboardReveal = useRevealAboveKeyboard();
  const block = useRef<View>(null);
  const [settled, setSettled] = useState(false);
  useEffect(() => { setSettled(true); }, []);
  const draft = useRetainedDraft<{ body: string }>({ surface: taskCommentSurface, item: taskID, empty: { body: '' }, fresh: settled });
  const body = draft.value.body;
  const sending = draft.pending === 'sending';
  const uncertain = draft.pending === 'uncertain';
  // An unconfirmed comment is posted again only once the task has been read
  // again successfully, so the person has seen whether it landed. A failed
  // read again says so and offers its own Retry; Discard stays available.
  const count = taskMessageLength(body);
  const tooLong = count > TASK_COMMENT_MAX;
  const ready = draft.shown && count > 0 && !tooLong && !sending && !(uncertain && lastRead !== 'read');
  async function post() {
    if (!ready) return;
    // Post again from an unconfirmed comment: a refusal of this retry keeps the lock.
    const retrying = uncertain;
    // Begun in the press's own turn: a second press finds it pending.
    const attempt = draft.begin();
    if (!attempt) return;
    try {
      // Record 15068: the post waits for its answer with no read deadline, as on
      // the website: a timer that does not stop the request locked a slow
      // comment as unconfirmed while it still landed, and posting again added it twice.
      await addTaskComment(writer, taskID, attempt.value.body);
      attempt.settle('done');
      onPosted();
    } catch (error) {
      if (error instanceof WriterSessionChanged || isDemoPractice(error)) {
        attempt.settle({ failed: retrying ? COMMENT_RETRY_REFUSED : 'failed' });
      } else {
        attempt.settle('uncertain');
        onPosted();
      }
    }
  }
  if (!draft.shown) return <SavedWorkWaiting failure={draft.readFailure} />;
  return <View ref={block} style={styles.section}>
    <TextInput
      accessibilityLabel={t('Comment on this task')}
      multiline
      accessibilityHint={tooLong ? t('Shorten this text to 2,000 characters or fewer.') : undefined}
      editable={!sending && !uncertain}
      keyboardAppearance={theme.appearance}
      selectionColor={theme.primary}
      value={body}
      onChangeText={(value) => draft.set({ body: value })}
      onFocus={() => keyboardReveal.reveal(block.current)}
      onBlur={() => keyboardReveal.release(block.current)}
      placeholder={t('Add a comment…')}
      placeholderTextColor={theme.quietForeground}
      style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
    />
    <Text style={[styles.counter, { color: theme.mutedForeground }]}>{count.toLocaleString(locale)}/{TASK_COMMENT_MAX.toLocaleString(locale)}</Text>
    {uncertain ? <>
      <Notice accessibilityRole="alert">{t('We could not confirm this comment was posted. Check the comments above first: posting it again may add it twice.')}</Notice>
      {draft.failed === COMMENT_RETRY_REFUSED ? <Notice accessibilityRole="alert">{t('Post again was refused before it was sent. The first post is still unconfirmed, so it stays locked.')}</Notice> : null}
      {lastRead === 'failed' ? <>
        <Notice accessibilityRole="alert">{t('The comments could not be read again. Read them again before posting this comment again.')}</Notice>
        <Button label={t('Read the comments again')} variant="secondary" onPress={onPosted} />
      </> : null}
    </> : draft.failed ? <Notice accessibilityRole="alert">{t('The comment could not be posted. Your comment is still here.')}</Notice> : null}
    <Button label={sending ? t('Posting…') : uncertain ? t('Post again') : draft.failed ? t('Retry') : t('Post comment')} busy={sending} disabled={!ready}
      disabledReason={sending ? t('Wait for the comment to finish posting.') : uncertain && lastRead === 'reading' ? t('Reading the comments again…')
        : uncertain ? t('Read the comments again first.') : tooLong ? t('Shorten this text to 2,000 characters or fewer.') : t('Write a comment first.')}
      // #17019: a keyboard passes a greyed button by, so its reason stands under it. The alert above already says a failed reading.
      disabledReasonInline={uncertain && lastRead === 'failed' ? true : 'always'}
      onPress={() => { void post(); }} />
    {uncertain ? <Button label={t('Discard')} variant="secondary" disabled={sending} disabledReason={t('Wait for the comment to finish posting.')} onPress={() => draft.discard()} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  kind: { fontSize: 14, lineHeight: 19, ...typeface.control },
  section: { gap: spacing.sm, marginTop: spacing.md },
  sectionTitle: { fontSize: 17, lineHeight: 22, ...typeface.controlStrong },
  item: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  itemText: { flexShrink: 1, fontSize: 16, lineHeight: 22 },
  timeline: { paddingVertical: spacing.xs, borderLeftWidth: 2, paddingLeft: spacing.sm, gap: 2 },
  timelineText: { fontSize: 15, lineHeight: 20 },
  timelineWhen: { fontSize: 13, lineHeight: 18 },
  comment: { padding: spacing.sm, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, gap: 2 },
  commentWho: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  commentBody: { fontSize: 16, lineHeight: 22 },
  input: { minHeight: minimumTouchTarget, maxHeight: 160, paddingHorizontal: spacing.sm, paddingVertical: 10, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, fontSize: 16, lineHeight: 22 },
  counter: { alignSelf: 'flex-end', fontSize: 11, lineHeight: 15, ...typeface.control },
  sheetBody: { gap: spacing.sm },
  choice: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  choiceStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  choiceText: { flexShrink: 1, fontSize: 16, lineHeight: 22 },
});

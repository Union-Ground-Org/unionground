import { isDemoPractice, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
// #13581: one keyboard sheet for chapter tasks. Personal device-only quick
// capture keeps its own storage; it no longer owns the Work tab's Add.
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { BottomSheet } from './BottomSheet';
import { SheetAnswer } from './SheetAnswer';
import { useNoticeInView } from './useNoticeInView';
import { DateField } from './DateField';
import { TextInput } from './Text';
import { Body, Button } from './ui';
import { useChapterTaskTools } from '../lib/chapterTaskAccess';
import { settleBusinessWrite } from '../lib/businessWriteContinuation';
import { mobileScreenFormatter } from '../lib/organizationRegionalFormats';
import { usePlusChoiceHandler } from '../lib/plusChooser';
import { barCarriesPageAction } from '../lib/tabBarAction';
import { taskCreatedText, taskStatusLabels } from '../lib/taskLabels';
import { lookForSaved } from '../lib/unansweredWrite';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { SavedWorkWaiting } from './SavedWorkCheckFailed';
import { defineRetainedSurface, type Held } from '../lib/retainedDraft';
import { useRetainedDraftKey } from '../lib/resumeDraftHolder';
import { useSentWords, useWordsWithChoices } from '../lib/keptWords';
import { useUnansweredSends, type UnansweredSend } from '../lib/unansweredSends';
import { useBusinessOperation, useBusinessRequests, useBusinessState, useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { searchFinds } from '../../../../src/lib/nameSearch.js';
import { createQuickAddTask, loadTaskPlaces, quickAddMayRetry, type MessageTaskSource } from '../services/taskQuickAdd';
import { isTaskTitle, loadTaskAssignees, TASK_TITLE_MAX, taskEditFailure, type TaskAssignee } from '../services/taskEditing';
import type { MyWorkTask, MyWorkTaskStatus } from '../services/myWorkTasks';
import { findOwnNewTask, newestOwnTaskTime, type SentTask } from '../services/ownNewTask';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

/** `foundTitle`: the task was found after its answer was lost (#16114), so the page names it.
 *  `draftKept`: another task begun since then still waits in the form (#17249). */
export type TaskCreated = { task: MyWorkTask; assigneeId: string | null; place: string; created?: boolean; foundTitle?: string; draftKept?: boolean };
type Props = {
  onCreated: (result: TaskCreated) => void;
  requested?: boolean;
  onRequested?: () => void;
  /** The visible board column; undefined for List, null while Work is settling. */
  startStatus?: MyWorkTaskStatus | null;
  source?: MessageTaskSource;
  onDismiss?: () => void;
  /** The control that opened the sheet when the built-in Add button is suppressed. */
  returnFocusRef?: RefObject<View | null>;
  /** Opens an already-linked task returned by server deduplication on replay. */
  onOpenTask?: (task: MyWorkTask) => void;
  /** My work: names a task whose create was never answered while the sheet is closed. */
  namesUnanswered?: boolean;
  /** Called before `onCreated` when the sheet was closed before the answer came. */
  onLate?: () => void;
};

export function TaskQuickAdd(props: Props) {
  const app = useApp();
  const focused = useIsFocused();
  const { canCreate } = useChapterTaskTools();
  const chapter = app.dashboard?.member.chapterID;
  const sourceMatches = !props.source
    || (props.source.chapterId === chapter && props.source.organizationId === app.organizationID);
  const eligible = focused && canCreate && !app.locked && !app.privacyCovered && Boolean(chapter) && sourceMatches;
  const selectionKey = JSON.stringify([
    app.session?.user.id ?? null,
    app.organizationID ?? null,
    chapter ?? null,
    props.source?.kind ?? null,
    props.source?.id ?? null,
    props.source?.chapterId ?? null,
    props.source?.organizationId ?? null,
    app.sampleHat ?? null,
    app.chosenStaffRole ?? null,
    [...(app.authorizedRoles ?? [])].sort(),
    [...(app.chapterRoles ?? [])].sort(),
    [...(app.organizationRoles ?? [])].sort(),
    (app.chapterMemberships ?? [])
      .filter((entry) => entry.selected)
      .map((entry) => `${entry.organizationID}:${entry.chapterID}`)
      .sort(),
  ]);
  const [pendingFor, setPendingFor] = useState<string | null>(null);
  const retiredRequest = useRef(false);
  const consumeRequest = useRef(props.onRequested);
  consumeRequest.current = props.onRequested;
  const dismissRequest = useRef(props.onDismiss);
  dismissRequest.current = props.onDismiss;
  useEffect(() => {
    if (props.source && !focused) {
      retiredRequest.current = false;
      dismissRequest.current?.();
    }
  }, [props.source, focused]);
  useEffect(() => {
    if (!props.requested) {
      retiredRequest.current = false;
      return;
    }
    if (retiredRequest.current || !focused) return;
    if (eligible) {
      retiredRequest.current = true;
      setPendingFor(selectionKey);
      consumeRequest.current?.();
      return;
    }
    // Retire a stale ?add=task intent once focused and settled ineligible,
    // so it cannot pop later under a different selection (#13762 area 8).
    if (app.mode === 'booting' || !app.dashboard) return;
    retiredRequest.current = true;
    consumeRequest.current?.();
  }, [props.requested, focused, eligible, selectionKey, app.mode, app.dashboard]);
  useEffect(() => {
    if (pendingFor !== null && (!eligible || pendingFor !== selectionKey)) {
      setPendingFor(null);
    }
  }, [eligible, selectionKey, pendingFor]);
  const consumePending = useCallback(() => { setPendingFor(null); }, []);
  // The in-flight sheet, pending open, and callbacks never survive into another
  // identity, role, or selected chapter. The writer also proves the initiating
  // session at dispatch.
  if (!eligible || !chapter) return null;
  return (
    <TaskQuickAddContent
      key={selectionKey}
      chapter={chapter}
      requestedPending={pendingFor === selectionKey}
      onPendingConsumed={consumePending}
      {...props}
    />
  );
}

type TaskQuickAddDraft = { title: string; status: MyWorkTaskStatus; statusPicked: boolean; date: string; assigneeId: string | null; place: string };
const taskQuickAddSurface = defineRetainedSurface<Held<TaskQuickAddDraft>>('task-quick-add');
const EMPTY_TASK_QUICK_ADD: TaskQuickAddDraft = { title: '', status: 'to_do', statusPicked: false, date: '', assigneeId: null, place: 'General' };
// #16114: a create whose answer was lost, with the person's newest task from
// before it was sent and everything it was sent with. It outlives the sheet:
// Retry looks for it first and never sends it unseen.
// `draftPlace` is the place its draft held, which can differ from the one offered and sent.
type SentQuickTask = SentTask & { assigneeId: string | null; since: string | null; draftPlace: string };
/** The unanswered task that was just found (in `foundIn`) or discarded, and whether a newer draft stays. */
type SettledTask = { title: string; foundIn: string | null; draftKept: boolean };
const unansweredTaskSurface = defineRetainedSurface<readonly UnansweredSend<SentQuickTask>[]>('task-quick-add-unanswered');
const TASK_QUICK_ADD_WORDS: readonly (keyof TaskQuickAddDraft)[] = ['title'];

function TaskQuickAddContent({
  chapter, onCreated, startStatus, requestedPending, onPendingConsumed, source, onDismiss, returnFocusRef, onOpenTask, namesUnanswered = false, onLate,
}: Props & { chapter: string; requestedPending: boolean; onPendingConsumed: () => void }) {
  const app = useApp();
  const { t, locale } = useNativeUi();
  const theme = useTheme();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, chapter);
  const [open, setOpen] = useState(false);
  const stillOpen = useRef(open);
  stillOpen.current = open;
  const [manualPending, setManualPending] = useState(false);
  const [picker, setPicker] = useState<'status' | 'date' | 'person' | 'place' | null>(null);
  const quickItem = JSON.stringify([chapter, app.sampleHat ?? app.chosenStaffRole ?? null, source ? `${source.kind}:${source.id}` : 'general']);
  const quickDraft = useWordsWithChoices<TaskQuickAddDraft>({ surface: taskQuickAddSurface, item: quickItem, empty: EMPTY_TASK_QUICK_ADD, words: TASK_QUICK_ADD_WORDS, scope: 'organization' });
  const sendWords = useSentWords(useRetainedDraftKey(app, taskQuickAddSurface, quickItem, 'organization'));
  const creates = useUnansweredSends(unansweredTaskSurface, quickItem, 'organization');
  // The unanswered create this sheet is about; its fields are shown as sent.
  const [askedID, setAskedID] = useBusinessDraftState<string | null>(null);
  const asked = creates.unanswered.find((row) => row.id === askedID) ?? null;
  const uncertain = asked !== null;
  const typed = quickDraft.value;
  const sameTitle = (row: UnansweredSend<SentQuickTask>) => row.sent.title.trim() === typed.title.trim();
  // #17249: the same title alone can be another task, with its own person, date or place.
  const sameDraft = ({ sent }: Pick<UnansweredSend<SentQuickTask>, 'sent'>) => sent.title.trim() === typed.title.trim() && sent.status === typed.status
    && sent.dueDate === (typed.date || null) && sent.assigneeId === typed.assigneeId && sent.draftPlace === typed.place;
  const untouched = !typed.title.trim() && !typed.statusPicked && !typed.date && typed.assigneeId === null;
  const shown = asked ? { ...asked.sent, date: asked.sent.dueDate ?? '', place: asked.sent.workstream } : typed;
  const { title, status, date, assigneeId } = shown;
  const setTitle = (next: string) => quickDraft.set({ title: next });
  const setStatus = (next: MyWorkTaskStatus) => quickDraft.set({ status: next });
  const setStatusPicked = (next: boolean) => quickDraft.set({ statusPicked: next });
  const setDate = (next: string) => quickDraft.set({ date: next });
  const setAssigneeId = (next: string | null) => quickDraft.set({ assigneeId: next });
  const setPlace = (next: string) => quickDraft.set({ place: next });
  const [people, setPeople] = useState<TaskAssignee[]>([]);
  const [places, setPlaces] = useState<string[] | null>(null);
  // A place that is no longer offered gives way to the first one that is.
  const place = places === null || places.includes(shown.place) ? shown.place : places[0] ?? '';
  const [query, setQuery] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useBusinessState(false);
  const [operate] = useBusinessOperation<boolean>(setBusy, false);
  const [error, setError] = useBusinessDraftState('');
  const newestOwn = useRef<string | null>(null);
  const [attempts, setAttempts] = useBusinessDraftState(0);
  const other = busy || (open && asked) ? undefined : creates.unanswered[0];
  const unconfirmed = other ? t('We couldn’t confirm that the task “{title}” was created.', { title: other.sent.title }) : null;
  const askedLine = asked && !busy && !error ? t('We couldn’t confirm that this task was created. Retry looks for it first and creates it only if it is not there.') : null;
  const onItsWay = busy || asked || other ? undefined : creates.sending[0];
  const onItsWayLine = onItsWay ? t('The task “{title}” is still being sent.', { title: onItsWay.sent.title }) : null;
  const twin = !busy && !asked && creates.sending.some(sameTitle);
  // Said aloud without the task's title, which somebody nearby could hear (#15979).
  const unconfirmedSaid = other ? t('We couldn’t confirm that one of your new tasks was created.') : null;
  const [settled, setSettled] = useBusinessDraftState<SettledTask | null>(null);
  const keptLine = settled?.draftKept ? t('What you typed since then is still in New task.') : null;
  const settledLine = !settled || busy || asked || error ? null : settled.foundIn === null
    ? [t('The unconfirmed task “{title}” was discarded.', { title: settled.title }), keptLine].filter(Boolean).join(' ')
    : taskCreatedText(t, { place: settled.foundIn, foundTitle: settled.title, draftKept: settled.draftKept });
  const settledSaid = settledLine ? [settled?.foundIn === null ? t('The unconfirmed task was discarded.') : null, keptLine].filter(Boolean).join(' ') : null;
  useAlertAnnouncement(open ? (busy ? null : error || askedLine || [settledSaid, unconfirmedSaid].filter(Boolean).join(' ')) : namesUnanswered ? unconfirmedSaid : null, attempts);
  // At the largest text the page's title and its first buttons fill the screen.
  const unconfirmedOnPage = useNoticeInView(namesUnanswered && !open ? other ?? null : null);
  const [saved, setSaved] = useBusinessDraftState(false);
  const [existingTask, setExistingTask] = useBusinessDraftState<MyWorkTask | null>(null);
  const opener = useRef<View>(null);
  const pendingOpenTask = useRef<MyWorkTask | null>(null);
  // Apply the view's default once, when opening; a kept draft keeps its status.
  const start = () => {
    setPicker(null);
    setExistingTask(null);
    pendingOpenTask.current = null;
    // A task that was never confirmed comes first, unless another one is begun.
    const waiting = creates.unanswered.find(sameDraft) ?? (untouched ? creates.unanswered[0] : undefined);
    if ((waiting?.id ?? null) !== askedID) setError('');
    setAskedID(waiting?.id ?? null);
    if (!typed.statusPicked && !typed.title.trim()) quickDraft.suggest({ status: startStatus ?? 'to_do' });
    setOpen(true);
  };
  const startRef = useRef(start);
  startRef.current = start;
  const requestOpen = () => setManualPending(true);
  const ready = startStatus !== null;
  const shouldOpen = requestedPending || manualPending;
  // #13762: Task is a choice of + beside the bottom bar (or inside the page on
  // older iPhones before iOS 26); in focus this sheet takes it in place, and
  // another tab links here with ?add=task.
  const phoneCarriesAction = barCarriesPageAction() || Platform.OS === 'ios';
  usePlusChoiceHandler('task', !source && phoneCarriesAction ? requestOpen : null);
  useEffect(() => {
    if (!shouldOpen || !ready) return;
    setManualPending(false);
    if (requestedPending) onPendingConsumed();
    startRef.current();
  }, [shouldOpen, ready, requestedPending, onPendingConsumed]);
  useEffect(() => {
    if (!open) return;
    const ticket = requests.capture();
    let active = true;
    setLoadError(false);
    setPlaces(null);
    void Promise.all([loadTaskPlaces(writer, chapter), loadTaskAssignees(writer), source ? null : newestOwnTaskTime(writer)]).then(([nextPlaces, nextPeople, newest]) => {
      if (!active || !ticket.isCurrent()) return;
      newestOwn.current = newest;
      setPlaces(nextPlaces); setPeople(nextPeople);
    }).catch(() => { if (active && ticket.isCurrent()) setLoadError(true); });
    return () => { active = false; };
  }, [open, revision, writer, requests, chapter, source]);

  // The answer can stay away while the next sheet already stands open.
  const newestUnanswered = creates.unanswered[creates.unanswered.length - 1]?.id ?? null;
  useEffect(() => {
    if (open && !busy && picker === null && untouched && newestUnanswered) setAskedID((current) => current ?? newestUnanswered);
    // Only its arrival counts: a field emptied later is the person's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newestUnanswered]);

  const close = () => { setOpen(false); };
  const handleClosed = () => {
    const target = pendingOpenTask.current;
    pendingOpenTask.current = null;
    onDismiss?.();
    if (target) onOpenTask?.(target);
  };
  const placeOffered = places?.includes(place) === true;
  // An unanswered task can be looked for also when no place is left for a new one.
  const placeMissing = asked ? places === null : !placeOffered;
  const create = () => operate(true, async () => {
    if (busy || saved || existingTask || twin || !isTaskTitle(title) || placeMissing) return;
    const current = requests.capture().isCurrent;
    setError(''); setSettled(null);
    const again = asked ?? creates.unanswered.find(sameTitle) ?? null;
    // Another task begun on this sheet is no part of what was sent and stays.
    const finish = (task: MyWorkTask, sent: SentQuickTask, foundTitle?: string) => settleBusinessWrite(writer, {
      current,
      accepted: () => { setSaved(true); if (sameDraft({ sent })) setTitle(''); },
      stale: () => setError(t('The change was saved. Reopen this screen to see it.')),
      refresh: () => {
        if (!stillOpen.current) onLate?.();
        const own = sameDraft({ sent });
        const draftKept = !own && typed.title.trim() !== '';
        const madeIn = foundTitle ? task.workstream || sent.workstream : sent.workstream;
        onCreated({ task, assigneeId: sent.assigneeId, place: madeIn, created: true, ...(foundTitle ? { foundTitle } : {}), ...(draftKept ? { draftKept } : {}) });
        // The next form holds that draft, and says what became of the other task.
        if (draftKept) setSettled({ title: sent.title, foundIn: madeIn, draftKept });
        close(); setSaved(false); if (own) quickDraft.set({ ...EMPTY_TASK_QUICK_ADD, place });
      },
    });
    // After a lost answer: true when the task is there and named; otherwise the
    // sheet says that it is not, or that the tasks could not be read.
    const foundAfterAll = async (entry: UnansweredSend<SentQuickTask>): Promise<'found' | 'absent' | 'unread'> => {
      const { sent } = entry;
      const result = await lookForSaved(writer, current, () => findOwnNewTask(writer, { title: sent.title, status: sent.status, dueDate: sent.dueDate, workstream: sent.workstream }, sent.since));
      if (typeof result === 'object') { creates.forget(entry.id); await finish(result.entry, sent, result.entry.title); return 'found'; }
      if (current()) {
        creates.keep(entry);
        setAskedID(entry.id);
        setError(result === 'absent'
          ? t('We couldn’t confirm that the task was created. We read the tasks again and it is not there. Retry looks once more before it creates it.')
          : t('We couldn’t confirm that the task was created, and the tasks could not be read. When you are connected, Retry looks there first, so it is not created twice.'));
      }
      return result;
    };
    const fields = { title, status, dueDate: date || null, workstream: place, assigneeId };
    const entry = creates.entryFor({ ...fields, since: again ? again.sent.since : newestOwn.current, draftPlace: asked ? asked.sent.draftPlace : typed.place }, again);
    // The same message never makes a second task, so its words may come back.
    const refused = (failure: unknown) => Boolean(source) || quickAddMayRetry(failure);
    const send = () => createQuickAddTask(writer, fields, current, source);
    const sendOwn = () => (sameDraft(entry) ? sendWords(send, { error: refused }) : send());
    try {
      if (again) {
        if (await foundAfterAll(again) !== 'absent' || !current() || !placeOffered) return;
        // The newer draft waits: sent now, it would end the word about a task that does not exist.
        if (!asked && !sameDraft(again)) return;
        setError('');
      }
      const { task, created } = await (source ? sendOwn() : creates.during(entry, sendOwn, { error: refused }, again));
      if (!created) {
        await settleBusinessWrite(writer, {
          current,
          accepted: () => { setPicker(null); setExistingTask(task); },
          stale: () => {},
          refresh: () => { onCreated({ task, assigneeId, place, created: false }); },
        });
        return;
      }
      await finish(task, entry.sent);
    } catch (failure) {
      if (!current()) return;
      if (!source && !quickAddMayRetry(failure)) { await foundAfterAll(entry); return; }
      setError(isDemoPractice(failure) ? t(PRACTICE_ONLY) : taskEditFailure(failure) === 'not_allowed' ? t('You don’t have access to create a campaign task right now.')
          : t('The task could not be created. Check its title and choices, then retry.'));
    } finally { setAttempts((value) => value + 1); }
  });
  const statusText = (value: string) => t(taskStatusLabels.get(value) ?? 'To do');
  const person = people.find((entry) => entry.id === assigneeId)?.label ?? t('Unassigned');
  const matches = picker === 'person' && places !== null && !loadError
    ? people.filter((entry) => searchFinds(query, entry.label)).slice(0, 20) : null;
  const dateText = date ? mobileScreenFormatter(locale, { dateStyle: 'medium' }).format(new Date(`${date}T12:00:00`)) : t('No due date');
  const existingTaskSummary = existingTask
    ? [
        statusText(existingTask.status),
        existingTask.workstream || null,
        existingTask.dueDate ? mobileScreenFormatter(locale, { dateStyle: 'medium' }).format(new Date(`${existingTask.dueDate}T12:00:00`)) : null,
      ].filter(Boolean).join(' · ')
    : '';
  const inputStyle = [styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }];
  const choice = (key: string, label: string, chosen: boolean, select: () => void) => <Button fitWords keepPill key={key} label={label} variant={chosen ? 'primary' : 'secondary'} selected={chosen} disabled={busy} busy={busy} onPress={() => { select(); setPicker(null); }} />;
  return <>
    {namesUnanswered && !open && other ? <View ref={unconfirmedOnPage} collapsable={false} style={styles.unconfirmed}>
      <Body accessibilityRole="alert">{unconfirmed}</Body>
      <Button label={t('Check this task')} variant="secondary" onPress={() => { start(); setSettled(null); setAskedID(other.id); }} />
    </View> : null}
    {!source && !phoneCarriesAction ? <Button label={t('Add')} focusRef={opener} onPress={requestOpen} /> : null}
    <BottomSheet
      open={open}
      title={existingTask ? t('Linked task already exists') : picker === 'person' ? t('Assignee') : picker === 'place' ? t('Place') : picker === 'status' ? t('Status') : picker === 'date' ? t('Due date') : t('New task')}
      onClose={() => { setSettled(null); close(); }}
      onClosed={handleClosed}
      returnFocusRef={returnFocusRef ?? opener}
      testID="task-quick-add-sheet"
      page={picker ?? undefined}
      footer={existingTask
        ? onOpenTask
          ? <Button label={t('Open linked task')} onPress={() => { pendingOpenTask.current = existingTask; close(); }} />
          : <Button label={t('Close')} onPress={close} />
        : picker ? <Button label={t('Back')} disabled={busy} busy={busy} onPress={() => setPicker(null)} />
          : <Button label={t((error || uncertain) && !saved ? 'Retry' : 'Create task')} disabled={busy || saved || twin || !isTaskTitle(title) || placeMissing} busy={busy}
            disabledReason={twin && onItsWayLine ? onItsWayLine : !isTaskTitle(title) ? t('Enter a task title (1–160 characters).') : t('Choose an available place.')} onPress={() => { void create(); }} />}>
      {existingTask ? <>
        <Body accessibilityRole="alert">{t('This message already has a linked task. Your new title and choices were not applied.')}</Body>
        <Body>{existingTask.title}</Body>
        {existingTaskSummary ? <Body muted>{existingTaskSummary}</Body> : null}
      </> : null}
      {!existingTask && picker === null ? <>
        {askedLine ? <Body accessibilityRole="alert">{askedLine}</Body> : null}
        {other ? <>
          <Body accessibilityRole="alert">{unconfirmed}</Body>
          <Button label={t('Check this task')} variant="secondary" onPress={() => { setError(''); setSettled(null); setAskedID(other.id); }} />
        </> : null}
        {onItsWayLine ? <Body muted>{onItsWayLine}</Body> : null}
        {source ? <Body muted>{t('The message will be linked. Its text won’t be copied.')}</Body> : null}
        {!quickDraft.shown ? <SavedWorkWaiting failure={quickDraft.readFailure} line={t('Checking your current access…')} />
        : <TextInput autoFocus accessibilityLabel={t('New task title')} value={title} onChangeText={setTitle} editable={!busy && !saved && !uncertain}
          maxLength={TASK_TITLE_MAX} multiline style={inputStyle} keyboardAppearance={theme.appearance} selectionColor={theme.primary} />}
        {quickDraft.shown && !isTaskTitle(title) ? <Body muted>{t('Enter a task title (1–160 characters).')}</Body> : null}
        <View style={styles.chips}>
          <Button label={statusText(status)} accessibilityLabel={`${t('Status')}: ${statusText(status)}`} variant="secondary" disabled={busy || saved || uncertain} disabledReason={error || askedLine || t('The task was already created.')} busy={busy} onPress={() => setPicker('status')} />
          <Button label={dateText} accessibilityLabel={`${t('Due date')}: ${dateText}`} variant="secondary" disabled={busy || saved || uncertain} disabledReason={error || askedLine || t('The task was already created.')} busy={busy} onPress={() => setPicker('date')} />
          <Button label={person} accessibilityLabel={`${t('Assignee')}: ${person}`} variant="secondary" disabled={busy || saved || uncertain} disabledReason={error || askedLine || t('The task was already created.')} busy={busy} onPress={() => setPicker('person')} />
        </View>
        <Button label={t('Place: {place}', { place })} variant="quiet" disabled={busy || saved || uncertain || places === null} disabledReason={error || askedLine || t('Loading task choices…')} busy={busy} onPress={() => setPicker('place')} />
        {places?.length === 0 ? <Body>{t('No places are available for a new task.')}</Body> : null}
      </> : null}
      {!existingTask && picker === 'status' ? (['backlog', 'to_do', 'in_progress', 'needs_review', 'done'] as const).map((value) => choice(value, statusText(value), status === value, () => {
        setStatus(value);
        setStatusPicked(true);
      })) : null}
      {!existingTask && picker === 'date' ? <DateField label={t('Due date')} value={date} onChange={setDate} editable={!busy} fallback={<Body>{t('The calendar is unavailable on this device.')}</Body>} /> : null}
      {!existingTask && picker === 'person' ? <>
        <TextInput keyboardAppearance={theme.appearance} selectionColor={theme.primary} accessibilityLabel={t('Find a person')}
          placeholder={t('Find a person')} placeholderTextColor={theme.quietForeground} value={query} onChangeText={setQuery} editable={!busy} style={inputStyle} />
        {choice('unassigned', t('Unassigned'), assigneeId === null, () => setAssigneeId(null))}
        {matches?.map((entry) => choice(entry.id, entry.label, assigneeId === entry.id, () => setAssigneeId(entry.id)))}
        {matches && matches.length === 0 && query.trim() ? <Body muted accessibilityRole="alert">{t('No worker matches that name.')}</Body>
          : matches?.length ? <Body muted>{t('Search for a name to narrow the list.')}</Body> : null}
      </> : null}
      {!existingTask && picker === 'place' ? places?.map((name) => choice(name, name, name === place, () => setPlace(name))) : null}
      {!existingTask && loadError ? <><Body accessibilityRole="alert">{t('Task choices could not be loaded. Try again.')}</Body><Button label={t('Try again')} onPress={() => setRevision((value) => value + 1)} /></> : null}
      {!existingTask && places === null && !loadError ? <Body>{t('Loading task choices…')}</Body> : null}
      {!existingTask && picker === null && error ? <SheetAnswer answer={error}><Body accessibilityRole="alert">{error}</Body></SheetAnswer> : null}
      {!existingTask && picker === null && settledLine ? <SheetAnswer answer={settled}><Body accessibilityRole="alert">{settledLine}</Body></SheetAnswer> : null}
      {!existingTask && uncertain ? <Button label={t('Discard')} variant="destructive" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => {
        const own = sameDraft(asked);
        creates.forget(asked.id); setAskedID(null); setError('');
        setSettled({ title: asked.sent.title, foundIn: null, draftKept: !own && typed.title.trim() !== '' }); setAttempts((value) => value + 1);
        if (own) setTitle('');
        setRevision((value) => value + 1);
      }} /> : null}
    </BottomSheet>
  </>;
}

const styles = StyleSheet.create({
  unconfirmed: { gap: spacing.sm, alignItems: 'flex-start' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  input: { minHeight: minimumTouchTarget, fontSize: 16, lineHeight: 22, borderWidth: 1, borderRadius: radii.md, padding: spacing.md },
});

import { ReasonedPressable } from './ReasonedPressable';
import { useBusinessDraftState } from '../lib/useBusinessDraftState';
import { defineRetainedSurface, type Held } from '../lib/retainedDraft';
import { SavedWorkWaiting } from './SavedWorkCheckFailed';
import { useRetainedDraftKey } from '../lib/resumeDraftHolder';
import { useSentWords } from '../lib/keptWords';
import { useUnansweredSends, type UnansweredSend } from '../lib/unansweredSends';
import { UnansweredWords } from './UnansweredWords';
import { useRebasedRetainedDraft } from '../lib/rebasedRetainedDraft';
import { useApp } from '../state/AppProvider';
import { useBusinessOperation } from '../lib/useBusinessWriter';
import { BUSINESS_SAVED_STALE, settleBusinessWrite } from '../lib/businessWriteContinuation';
import { nativeChapterText, nativeUiText } from '../lib/nativeUiCopy';
import { useBusinessRequests, useBusinessWriter, useBusinessState } from '../lib/useBusinessWriter';
// The follow-up task form inside the connected-record sheet
// (BUG-UG-NATIVE-IOS-EVENT-FOLLOW-UP-TASK-OPENS-NOTHING-20261117, #9080).
// "Create follow-up task" made a task the server titles "Follow up on event"
// with nobody assigned, and the phone had no way to change either. This form
// opens on that task (and on a linked task Chapter work cannot open) so a
// chapter leader can give it a title, a person and a due date. The server
// rechecks every grant; the form only says plainly why a save did not go through.
// A save's outcome shows directly above Save task and is spoken on both phones
// (UX-UG-NATIVE-TASK-FORM-SAVE-CONFIRMATION-OFF-SCREEN-20261118, #9140):
// at the top of the form it sat off screen below a long assignee list, and
// `accessibilityLiveRegion` alone is Android-only, so VoiceOver heard nothing.

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useKeyboardRevealBlocks } from './keyboardRevealBlocks';
import { Text, TextInput } from './Text';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { type ConnectedLanguage, connectedTaskEditorCopy } from '../lib/connectedWorkflowsCopy';
import { searchFinds } from '../../../../src/lib/nameSearch.js';
import {
  TaskEditError,
  type EditableTask,
  type TaskAssignee,
  TASK_TITLE_MAX,
  isTaskDate,
  isTaskTitle,
  loadEditableTask,
  loadTaskAssignees,
  saveTaskEdits,
  taskEditFailure,
} from '../services/taskEditing';
import { useTheme } from '../theme/ThemeProvider';
import { useMemberChapterLabel } from '../services/memberSwitches';
import { minimumTouchTarget, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

// A chapter can hold hundreds of people; the list shows this many matches and
// asks for a name to narrow it, so the Save button stays within reach.
const PEOPLE_SHOWN = 20;

type Props = {
  language: ConnectedLanguage;
  /** Why the form opened (created here, or Chapter work could not open it). */
  intro?: string;
  /** Present only when Chapter work can open this task for the worn role. */
  onOpenInWork?: () => void;
  onSaved?: (task: EditableTask) => void;
  /**
   * Told as soon as the server accepts a save, even when this form has
   * closed since (#13692, ledger 1484 (c)): the host guards it with its own
   * account and thread scope, so it never reaches another person or thread.
   * onSaved stays under this form's own lifetime for its own screen.
   */
  onWritten?: (task: EditableTask) => void;
  /** The form sits directly on a Screen's page (the New task form in Tasks):
   *  its due date lifts the buttons under it above the keyboard (#11056).
   *  Left off inside the record-actions sheet, which scrolls on its own and
   *  must not scroll the page behind it (#11076). */
  liftAboveKeyboard?: boolean;
  taskId: string;
};

type TaskEditorDraft = { title: string; assigneeId: string | null; due: string };
const connectedTaskEditorSurface = defineRetainedSurface<Held<TaskEditorDraft>>('connected-task-editor');
const unansweredEditSurface = defineRetainedSurface<readonly UnansweredSend<TaskEditorDraft>[]>('connected-task-editor-unanswered');

export function ConnectedTaskEditor({ taskId, language, intro, onOpenInWork, onSaved, onWritten, liftAboveKeyboard = false }: Props) {
  const app = useApp();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, taskId);
  const theme = useTheme();
  const copy = connectedTaskEditorCopy[language];
  const chapterTerm = useMemberChapterLabel(true);
  const chapterCopy = (text: string): string => nativeChapterText(text, chapterTerm, language);
  const t = nativeUiText(language);
  const formTitle = copy.form;
  const scope = taskId;
  const [task, setTaskState] = useBusinessDraftState<EditableTask | null>(null, scope);
  const [people, setPeople] = useBusinessDraftState<TaskAssignee[] | null>(null, scope);
  const chapterID = app.chapterMemberships?.find((entry) => entry.selected)?.chapterID ?? app.dashboard?.member.chapterID ?? null;
  const taskItem = JSON.stringify([chapterID, app.sampleHat ?? app.chosenStaffRole ?? null, taskId]);
  const emptyTaskDraft = useMemo<TaskEditorDraft>(() => ({
    title: task?.title ?? '',
    assigneeId: task?.assigneeId ?? null,
    due: task?.dueDate ?? '',
  }), [task?.title, task?.assigneeId, task?.dueDate]);
  const taskDraft = useRebasedRetainedDraft({
    surface: connectedTaskEditorSurface,
    item: taskItem,
    saved: emptyTaskDraft,
    fresh: task !== null,
    scope: 'organization',
  });
  const sendTyped = useSentWords(useRetainedDraftKey(app, connectedTaskEditorSurface, taskItem, 'organization'), { settleOnKeyChange: false });
  // Record 17130: an edit that was never answered, after the form was left.
  const edits = useUnansweredSends(unansweredEditSurface, taskItem, 'organization');
  const lostEdit = edits.unanswered[0] ?? null;
  const isLostEdit = (now: TaskEditorDraft) => lostEdit !== null && now.title.trim() === lostEdit.sent.title.trim()
    && now.assigneeId === lostEdit.sent.assigneeId && now.due.trim() === lostEdit.sent.due.trim();
  const editLanded = task !== null && isLostEdit(emptyTaskDraft);
  const forgetEdit = edits.forget;
  useEffect(() => { if (editLanded && lostEdit) forgetEdit(lostEdit.id); });
  const sendWords = <R,>(work: () => Promise<R>) => {
    const error = (failure: unknown) => failure instanceof TaskEditError && failure.reason !== 'failed';
    return edits.during(edits.entryFor(taskDraft.value, lostEdit), () => sendTyped(work, { error }), { error }, lostEdit);
  };
  const justSaved = useRef<EditableTask | null>(null);
  const setTask = useCallback((next: EditableTask | null) => {
    if (next && task) {
      justSaved.current = next;
      taskDraft.discard();
    }
    setTaskState(next);
  }, [task, taskDraft, setTaskState]);
  const title = taskDraft.value.title;
  const assigneeId = taskDraft.value.assigneeId;
  const due = taskDraft.value.due;
  const setTitle = useCallback((next: string) => {
    if (justSaved.current && next === justSaved.current.title) return;
    justSaved.current = null;
    taskDraft.set({ title: next });
  }, [taskDraft]);
  const setAssigneeId = useCallback((next: string | null) => {
    if (justSaved.current && next === justSaved.current.assigneeId) return;
    justSaved.current = null;
    taskDraft.set({ assigneeId: next });
  }, [taskDraft]);
  const setDue = useCallback((next: string) => {
    if (justSaved.current && next === (justSaved.current.dueDate ?? '')) {
      justSaved.current = null;
      return;
    }
    justSaved.current = null;
    taskDraft.set({ due: next });
  }, [taskDraft]);
  const [query, setQuery] = useBusinessDraftState('', scope);
  const [busy, setBusy] = useBusinessState(true);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, false);
  const [error, setError] = useBusinessDraftState('', scope);
  const [notice, setNotice] = useBusinessDraftState('', scope);
  const [revision, setRevision] = useBusinessDraftState(0, scope);
  const announce = useAccessibilityAnnouncementQueue(`connected-task:${taskId}`);

  useEffect(() => {
    let current = true;
    setBusy(true); setError(''); setNotice('');
    void Promise.all([loadEditableTask(taskId), loadTaskAssignees()]).then(([loaded, roster]) => {
      if (!current) return;
      justSaved.current = null;
      setTaskState(loaded); setPeople(roster);
    }).catch((failure: unknown) => {
      if (!current) return;
      setTaskState(null);
      setError(copy.failures[taskEditFailure(failure)]);
    }).finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [taskId, writer, requests, revision, copy, setBusy, setError, setNotice, setTaskState, setPeople]);

  const { shown, hiddenPeople } = useMemo(() => {
    const roster = people ?? [];
    const matches = roster.filter((person) => searchFinds(query, person.label));
    const first = matches.slice(0, PEOPLE_SHOWN);
    const chosen = roster.find((person) => person.id === assigneeId);
    return { shown: chosen && !first.includes(chosen) ? [chosen, ...first] : first, hiddenPeople: matches.length > PEOPLE_SHOWN };
  }, [people, query, assigneeId]);

  const dueText = due.trim();
  const titleOk = isTaskTitle(title);
  const dueOk = dueText === '' || isTaskDate(dueText);
  const saveBlock = !titleOk ? copy.titleInvalid : !dueOk ? copy.dueDateInvalid : undefined;
  const saveFill = saveBlock ? theme.muted : theme.primary;
  const ready = task !== null;
  const wait = t('Wait for the current action to finish.');

  const save = async () => {
    await operate(true, async () => {
    if (!task || busy || !titleOk || !dueOk) return;
    const current = requests.capture().isCurrent;
     setError(''); setNotice('');
    try {
      const saved = await sendWords(() => saveTaskEdits(writer, task, { title, assigneeId, dueDate: dueText || null }));
      onWritten?.(saved);
      setTask(saved); setTitle(saved.title); setAssigneeId(saved.assigneeId); setDue(saved.dueDate ?? '');
      setNotice(copy.saved);
      if (await writer.isCurrent() && current()) announce(copy.saved);
      await settleBusinessWrite(writer, { current, accepted: () => {}, stale: () => setNotice(BUSINESS_SAVED_STALE), refresh: () => onSaved?.(saved) });
    } catch (failure) {
      if (!current()) return;
      const reason = copy.failures[taskEditFailure(failure)];
      setError(reason);
      if (await writer.isCurrent() && current()) announce(reason);
    }

    });
  };

  const fieldStyle = [styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }];
  // A load failure has no form to sit in, so it shows at the top; once the task
  // is open, every outcome (saved, or why not) shows next to Save task.
  // A save's outcome is spoken once, by the announcement queue alone; a live
  // region as well made Android speak it twice. A load failure has no
  // announcement, so its polite live region stays.
  const failure = error ? (
    <View accessibilityRole="alert" accessibilityLiveRegion={ready ? 'none' : 'polite'} style={styles.root}>
      <Text style={{ color: theme.destructive }}>{error}</Text>
      <ReasonedPressable accessibilityRole="button" disabledReason={wait} disabled={busy} onPress={() => setRevision((value) => value + 1)} style={[styles.button, { borderColor: theme.border }]}>
        <Text style={{ color: theme.primary }}>{copy.reload}</Text>
      </ReasonedPressable>
    </View>
  ) : null;
  const revealBlock = useKeyboardRevealBlocks()('due');
  const dueReveal = liftAboveKeyboard ? revealBlock : null;
  return (
    <View accessibilityRole="none" accessibilityLabel={formTitle} style={styles.root}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.foreground }]}>{formTitle}</Text>
      {intro ? <Text style={{ color: theme.mutedForeground }}>{chapterCopy(intro)}</Text> : null}
      {!ready ? failure : null}
      {!ready ? (busy ? <Text style={{ color: theme.mutedForeground }}>{copy.loading}</Text> : null)
        : !taskDraft.shown ? <SavedWorkWaiting failure={taskDraft.readFailure} line={t('Checking your current access…')} /> : (
        <>
          {lostEdit && !busy && !error && !editLanded ? <UnansweredWords entry={lostEdit}
            line={t('We couldn’t confirm your last change to this task, and the task does not show it: “{title}”.', { title: lostEdit.sent.title })}
            onPutBack={isLostEdit(taskDraft.value) ? undefined : () => taskDraft.set(lostEdit.sent)} onDiscard={() => edits.forget(lostEdit.id)} /> : null}
          <Text style={[styles.label, { color: theme.mutedForeground }]}>{copy.title}</Text>
          <TextInput
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            accessibilityLabel={copy.title}
            value={title}
            onChangeText={setTitle}
            editable={!busy}
            maxLength={TASK_TITLE_MAX}
            style={fieldStyle}
          />
          {!titleOk ? <Text style={{ color: theme.destructive }}>{copy.titleInvalid}</Text> : null}

          <Text style={[styles.label, { color: theme.mutedForeground }]}>{copy.assignee}</Text>
          <TextInput
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            accessibilityLabel={copy.findPerson}
            placeholder={copy.findPerson}
            placeholderTextColor={theme.quietForeground}
            value={query}
            onChangeText={setQuery}
            editable={!busy}
            maxLength={80}
            style={fieldStyle}
          />
          <View accessibilityRole="radiogroup" accessibilityLabel={copy.assignee} style={styles.people}>
            {[{ id: '', label: copy.unassigned }, ...shown].map((person) => {
              const selected = (assigneeId ?? '') === person.id;
              return (
                <ReasonedPressable
                  key={person.id || 'nobody'}
                  accessibilityRole="radio"
                  accessibilityLabel={person.label}
                  accessibilityState={{ selected, disabled: busy }}
                  disabledReason={wait} disabled={busy}
                  onPress={() => setAssigneeId(person.id || null)}
                  style={styles.personRow}
                >
                  <Text style={{ color: selected ? theme.primary : theme.foreground }}>
                    {selected ? '✓ ' : '○ '}{person.label}
                  </Text>
                </ReasonedPressable>
              );
            })}
            {shown.length === 0 && query.trim() ? <Text style={{ color: theme.mutedForeground }}>{copy.noPeople}</Text> : null}
            {hiddenPeople ? <Text style={{ color: theme.mutedForeground }}>{copy.narrowPeople}</Text> : null}
          </View>

          <Text style={[styles.label, { color: theme.mutedForeground }]}>{copy.dueDate}</Text>
          {/* The last field lifts the form's outcome and its buttons with it
              above the keyboard: iOS lifts only the focused field (#11056). */}
          <View {...dueReveal?.block} style={styles.block}>
          <TextInput
            {...dueReveal?.field}
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            accessibilityLabel={copy.dueDate}
            placeholder="2026-12-01"
            placeholderTextColor={theme.quietForeground}
            value={due}
            onChangeText={setDue}
            editable={!busy}
            maxLength={10}
            autoCapitalize="none"
            autoCorrect={false}
            style={fieldStyle}
          />
          {!dueOk ? <Text style={{ color: theme.destructive }}>{copy.dueDateInvalid}</Text> : null}

          {notice ? <Text accessibilityRole="text" style={{ color: theme.primary }}>{notice === BUSINESS_SAVED_STALE ? nativeUiText(language)(BUSINESS_SAVED_STALE) : notice}</Text> : null}
          {failure}
          <View style={styles.actions}>
            <ReasonedPressable
              accessibilityRole="button"
              reasonShown={!busy && Boolean(saveBlock)}
              accessibilityState={{ busy }}
              disabledReason={busy ? wait : saveBlock ?? wait} disabled={busy || Boolean(saveBlock)}
              onPress={() => { void save(); }}
              style={[styles.button, { backgroundColor: saveFill, borderColor: saveFill }]}
            >
              <Text style={{ color: saveBlock ? theme.mutedForeground : theme.primaryForeground }}>{copy.save}</Text>
            </ReasonedPressable>
            {onOpenInWork ? (
              <ReasonedPressable accessibilityRole="button" disabledReason={wait} disabled={busy} onPress={onOpenInWork} style={[styles.button, { borderColor: theme.border }]}>
                <Text style={{ color: theme.primary }}>{chapterCopy(copy.openInWork)}</Text>
              </ReasonedPressable>
            ) : null}
          </View>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.sm, marginTop: spacing.md },
  block: { gap: spacing.sm },
  heading: { fontSize: 16, lineHeight: 22, ...typeface.heading },
  label: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  input: { minHeight: minimumTouchTarget, paddingHorizontal: spacing.sm, borderWidth: 1, borderRadius: 12 },
  people: { gap: spacing.xs },
  personRow: { minHeight: minimumTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.xs },
  actions: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  button: {
    minHeight: minimumTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
});

import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { BottomSheet } from './BottomSheet';
import { DateField } from './DateField';
import { Text, TextInput } from './Text';
import { Button } from './ui';
import type { NativeUiText } from '../lib/nativeUiCopy';
import { isTaskDate, taskEditFailure, TaskRowSaveError, taskSaveUnconfirmed, type TaskAssignee, type TaskEditFailure } from '../services/taskEditing';
import { taskStatusTone } from '../lib/taskStatusTone';
import { useReduceMotion } from '../lib/reduceMotion';
import { pressedScale, pressedShadow } from '../theme/elevation';
import { STATUS_PILL_EDGE_WIDTH, statusTonePair } from '../theme/statusRamp';
import { useSaveRefusal } from '../lib/useSaveRefusal';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

// REQ-UNIONGROUND-TASKS-AND-WORK-LISTS-EDIT-IN-PLACE-20261208 (#13178): on the
// phone, a task row's status, priority, assignee and due date each open a sheet
// from the bottom with the same choices the website's row menu offers
// (src/components/TaskInlineEdit.jsx). A change says Saving, then Saved with
// Undo for a few seconds; a refused or failed change keeps the old value and
// says why. One whose answer was lost may be stored (#17272): it says so and the
// task is read again. The writes are the task screen's own RPCs, audited as there.
// The choices open in the phone's one shared sheet (BottomSheet, #13570;
// standards 3.5), and the due date is picked from the calendar (DateField).

export type TaskRowField = 'status' | 'priority' | 'assignee' | 'due';
export type TaskRowValues = { status: string; priority: string; assignee: string; dueDate: string | null };
export type TaskRowSavePatch = Partial<TaskRowValues> & { updatedAt?: string };
export const TASK_ROW_UNDO_MS = 6000;
const STATUS_CHOICES = ['backlog', 'to_do', 'in_progress', 'needs_review', 'done'];
const PRIORITY_CHOICES = ['high', 'medium', 'low'];

type Report = {
  field: TaskRowField;
  value: string | null;
  previous: string | null;
  valueText: string;
  previousText: string;
  phase: 'saving' | 'saved' | 'undone' | 'failed';
  reason?: string;
  staleReloaded?: boolean;
  unconfirmed?: boolean;
  savedUpdatedAt?: string;
};
type People = { status: 'loading' } | { status: 'failed' } | { status: 'several' } | { status: 'ready'; people: TaskAssignee[] };

type Props = {
  task: TaskRowValues & { id: string; title: string; updatedAt?: string };
  t: NativeUiText;
  statusText: (status: string) => string;
  priorityText: (priority: string) => string;
  dueText: (dueDate: string | null) => string;
  write: (field: TaskRowField, value: string | null, expectedUpdatedAt?: string) => Promise<{ updatedAt?: string | null } | void>;
  /** Everyone the task may be given to, and who holds it now (read when the sheet opens). */
  loadPeople: () => Promise<{ people: TaskAssignee[]; assigned: string[] }>;
  onSaved: (patch: TaskRowSavePatch) => void;
  /** Called when the server refuses a stale write (PT409), or when a write's answer was lost, so the caller can re-read the task. */
  onStale?: () => void;
  /** Outcome of the caller's latest task read, so a conflict alert only claims a refresh once the read completes and offers Retry if it fails. */
  staleReloadState?: 'reading' | 'failed' | 'read';
  /**
   * 'pills' (the Work list's rows, #13178) or 'rows' (the task screen, #13580):
   * a status chip, then Assignee, Due and Priority as rows, each opening the
   * same sheet. `readOnly` shows the same rows as plain text for a person who
   * may not change the task (W13).
   */
  layout?: 'pills' | 'rows';
  readOnly?: boolean;
};

function fieldName(field: TaskRowField, t: NativeUiText): string {
  if (field === 'status') return t('Status');
  if (field === 'priority') return t('Priority');
  if (field === 'assignee') return t('Assignee');
  return t('Due date');
}

function failureReason(reason: TaskEditFailure, t: NativeUiText, autoReload: boolean): string {
  if (reason === 'changed') {
    return autoReload
      ? t('This task changed elsewhere. It has been read again; try once more.')
      : t('This task changed elsewhere. Reload the list and try again.');
  }
  if (reason === 'not_allowed') return t('You can no longer change this task.');
  if (reason === 'unavailable') return t('This task is no longer available.');
  if (reason === 'dates') return t('The due date cannot be before the start date.');
  return t('The change could not be saved. Try again.');
}

export function patchFor(field: TaskRowField, value: string | null, label = ''): Partial<TaskRowValues> {
  if (field === 'status') return { status: value ?? '' };
  if (field === 'priority') return { priority: value ?? 'medium' };
  if (field === 'assignee') return { assignee: value ? label : 'Unassigned' };
  return { dueDate: value };
}

export function TaskFieldSheets({ task, t, statusText, priorityText, dueText, write, loadPeople, onSaved, onStale, staleReloadState, layout = 'pills', readOnly = false }: Props) {
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const [open, setOpen] = useState<TaskRowField | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [people, setPeople] = useState<People>({ status: 'loading' });
  const [date, setDate] = useState('');
  // The current assignee, known once the assignee sheet has read it.
  const [assignedID, setAssignedID] = useState<string | null>(null);
  const beginSave = useSaveRefusal(JSON.stringify([task.id, readOnly]));
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  // The task version when the current field sheet opened (#14464): a
  // background reload advancing task.updatedAt while the sheet holds an older
  // draft must not advance the write precondition for that draft.
  const openedUpdatedAt = useRef<string | undefined>(undefined);
  // The field button that opened the sheet; focus returns to it on close.
  const opener = useRef<View | null>(null);
  const buttons = useRef<Partial<Record<TaskRowField, View | null>>>({});
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; if (timer.current) clearTimeout(timer.current); };
  }, []);

  const valueOf = (field: TaskRowField): string | null => field === 'status' ? task.status : field === 'priority' ? task.priority : field === 'assignee' ? assignedID : task.dueDate;
  const textOf = (field: TaskRowField, value: string | null, label?: string): string => field === 'status' ? statusText(value ?? '')
    : field === 'priority' ? priorityText(value ?? 'medium')
      : field === 'assignee' ? (value ? label ?? task.assignee : t('Unassigned'))
        : dueText(value);

  async function change(field: TaskRowField, value: string | null, label?: string, undo = false, given?: { previous?: string | null; previousText?: string; expectedUpdatedAt?: string }) {
    const previous = given && 'previous' in given ? (given.previous ?? null) : valueOf(field);
    if ((previous ?? null) === (value ?? null)) return;
    const version = ++generation.current;
    const announceRefusal = beginSave();
    if (timer.current) clearTimeout(timer.current);
    const base = { field, value, previous, valueText: textOf(field, value, label), previousText: given?.previousText ?? textOf(field, previous) };
    setReport({ ...base, phase: 'saving' });
    try {
      const saved = await (given?.expectedUpdatedAt !== undefined ? write(field, value, given.expectedUpdatedAt) : write(field, value));
      if (!mounted.current || version !== generation.current) return;
      if (field === 'assignee') setAssignedID(value);
      const updatedAt = saved && typeof saved.updatedAt === 'string' && saved.updatedAt ? saved.updatedAt : undefined;
      onSaved(updatedAt ? { ...patchFor(field, value, label), updatedAt } : patchFor(field, value, label));
      setReport({ ...base, phase: undo ? 'undone' : 'saved', savedUpdatedAt: updatedAt });
      timer.current = setTimeout(() => { if (mounted.current && version === generation.current) setReport(null); }, TASK_ROW_UNDO_MS);
    } catch (error) {
      if (!mounted.current || version !== generation.current) return;
      const reason = taskEditFailure(error);
      const unconfirmed = taskSaveUnconfirmed(error);
      const staleReloaded = (unconfirmed || reason === 'changed') && Boolean(onStale);
      if (staleReloaded) onStale?.();
      const message = unconfirmed ? t('The change could not be confirmed. Check your connection and try again.') : failureReason(reason, t, staleReloaded);
      setReport({ ...base, phase: 'failed', reason: message, staleReloaded, unconfirmed });
      // Never speak the rollback value. A refresh has only just started,
      // and DemoPracticeNotice already owns the system alert for practice.
      if (!(error instanceof TaskRowSaveError && error.practice)) {
        announceRefusal(!staleReloaded ? message : t(unconfirmed ? 'The change could not be confirmed. Reading the task again…' : 'This task changed elsewhere. Reading it again…'));
      }
    }
  }

  function openSheet(field: TaskRowField) {
    opener.current = buttons.current[field] ?? null;
    openedUpdatedAt.current = task.updatedAt;
    setOpen(field);
    if (field === 'due') setDate(task.dueDate ?? '');
    if (field === 'assignee') {
      setPeople({ status: 'loading' });
      loadPeople().then((result) => {
        if (!mounted.current) return;
        setAssignedID(result.assigned[0] ?? null);
        setPeople(result.assigned.length > 1 ? { status: 'several' } : { status: 'ready', people: result.people });
      }, () => { if (mounted.current) setPeople({ status: 'failed' }); });
    }
  }

  function choose(value: string | null, label?: string) {
    const field = open;
    const expectedUpdatedAt = openedUpdatedAt.current;
    openedUpdatedAt.current = undefined;
    setOpen(null);
    if (field) void change(field, value, label, false, { expectedUpdatedAt });
  }

  const choice = (key: string, label: string, value: string | null, current: boolean, display?: string) => (
    <Pressable key={key} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: current }}
      onPress={() => choose(value, display)}
      style={({ pressed }) => [styles.choice, { borderColor: current ? theme.primary : theme.border, backgroundColor: pressed || current ? theme.muted : theme.popover }]}>
      <Text style={[styles.choiceText, { color: theme.foreground }]}>{current ? `✓ ${label}` : label}</Text>
    </Pressable>
  );

  // After a lost answer the line names only what the task was read to hold, never the value it had before.
  const unconfirmedText = (field: TaskRowField) => staleReloadState === 'reading' ? t('The change could not be confirmed. Reading the task again…')
    : staleReloadState === 'failed' ? t('The change could not be confirmed. The task could not be read again.')
      : t('The change could not be confirmed. The task was read again. {field}: {value}.', { field: fieldName(field, t), value: shownOf(field) });

  const fields: TaskRowField[] = ['status', 'priority', 'assignee', 'due'];
  const dateOk = date.trim() !== '' && isTaskDate(date.trim());
  // The list carries the assignee's name, not their id, so the button shows it as read.
  const shownOf = (field: TaskRowField) => field === 'assignee' ? (task.assignee && task.assignee !== 'Unassigned' ? task.assignee : t('Unassigned')) : textOf(field, valueOf(field));
  // The arrow is a glyph, not an icon font, so every suite that renders the
  // Work list keeps working without a vector-icons stand-in. The word beside
  // it is what a screen reader reads.
  const arrow = (priority: string) => <Text testID={`task-priority-${priority === 'high' || priority === 'low' ? priority : 'medium'}`} accessibilityElementsHidden importantForAccessibility="no"
    style={[styles.glyph, { color: priority === 'high' ? theme.statusDanger : priority === 'low' ? theme.statusInfo : theme.mutedForeground }]}>{priority === 'high' ? '↑' : priority === 'low' ? '↓' : '–'}</Text>;
  const fieldRow = (field: TaskRowField) => {
    const shown = shownOf(field);
    const inner = <>
      <Text style={[styles.rowLabel, { color: theme.mutedForeground }]}>{fieldName(field, t)}</Text>
      <View style={styles.rowValue}>
        {field === 'priority' ? arrow(task.priority) : null}
        <Text style={[styles.rowValueText, { color: theme.foreground }]}>{shown}</Text>
        {readOnly ? null : <Text accessibilityElementsHidden importantForAccessibility="no" style={[styles.glyph, { color: theme.mutedForeground }]}>›</Text>}
      </View>
    </>;
    if (readOnly) return <View key={field} accessible accessibilityLabel={`${fieldName(field, t)}: ${shown}`} style={[styles.row, { borderColor: theme.border }]}>{inner}</View>;
    return <Pressable key={field} ref={(node) => { buttons.current[field] = node; }} accessibilityRole="button" accessibilityLabel={`${fieldName(field, t)}: ${shown}`} accessibilityHint={t('Opens the choices for this task.')}
      onPress={() => openSheet(field)} style={({ pressed }) => [styles.row, { borderColor: theme.border, backgroundColor: pressed ? theme.muted : 'transparent' }]}>{inner}</Pressable>;
  };
  const statusChip = () => {
    const label = `${fieldName('status', t)}: ${shownOf('status')}`;
    // Tooling ledger 1514 (standards 2.8): the chip takes its state's colour,
    // the same pair a status pill uses (To do and Backlog grey, In progress
    // blue, Needs review amber, Done green), not one green for every state.
    const { surface, ink, edge } = statusTonePair(theme, taskStatusTone({ status: valueOf('status') ?? '' }));
    // Pressed keeps the chip's own colours, so its word keeps its contrast
    // (#13756 r1); the press shows as the app's shared press response, the
    // compression and the pressed shadow (no compression under Reduce Motion),
    // and the edge takes the word's ink, a cue that needs no motion and no
    // shadow, which Android draws only as elevation (#13756).
    const chipPressed = { ...pressedShadow, borderColor: ink, transform: [{ scale: reduceMotion ? 1 : pressedScale }] };
    const inner = <Text style={[styles.chipText, { color: ink }]}>{shownOf('status')}</Text>;
    if (readOnly) return <View accessible accessibilityLabel={label} style={[styles.chip, { borderColor: edge, backgroundColor: surface }]}>{inner}</View>;
    return <Pressable ref={(node) => { buttons.current.status = node; }} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={t('Opens the choices for this task.')}
      onPress={() => openSheet('status')} style={({ pressed }) => [styles.chip, { borderColor: edge, backgroundColor: surface }, pressed ? chipPressed : null]}>{inner}</Pressable>;
  };
  return <View style={styles.wrap}>
    {layout === 'rows' ? <>
      <View style={styles.chipLine}>{statusChip()}</View>
      <View testID="task-field-rows">{(['assignee', 'due', 'priority'] as TaskRowField[]).map(fieldRow)}</View>
    </> : <View style={styles.fields}>
      {fields.map((field) => {
        const shown = shownOf(field);
        const label = `${fieldName(field, t)}: ${shown}`;
        return <Pressable key={field} ref={(node) => { buttons.current[field] = node; }} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={t('Opens the choices for this task.')}
          onPress={() => openSheet(field)}
          style={({ pressed }) => [styles.field, { borderColor: theme.border, backgroundColor: pressed ? theme.muted : theme.secondary }]}>
          <Text style={[styles.fieldText, { color: theme.secondaryForeground }]}>{label}</Text>
        </Pressable>;
      })}
    </View>}
    {report ? <View style={styles.report}>
      {report.phase === 'failed'
        ? <Text accessibilityRole="alert" style={[styles.reportText, styles.failed, { color: theme.destructive }]}>{report.unconfirmed ? (report.staleReloaded ? unconfirmedText(report.field) : report.reason) : report.staleReloaded
          ? (staleReloadState === 'reading' ? t('This task changed elsewhere. Reading it again…')
            : staleReloadState === 'failed' ? t('This task changed elsewhere. The task could not be read again.')
              : (report.reason ?? ''))
          : t('Not saved. {field} is back to {value}. {reason}', { field: fieldName(report.field, t), value: report.previousText, reason: report.reason ?? '' })}</Text>
        : <Text accessibilityLiveRegion="polite" style={[styles.reportText, { color: theme.mutedForeground }]}>{report.phase === 'saving' ? t('Saving…')
          : report.phase === 'undone' ? t('Undone. {field} is back to {value}.', { field: fieldName(report.field, t), value: report.valueText })
            : t('Saved. {field} is now {value}.', { field: fieldName(report.field, t), value: report.valueText })}</Text>}
      {report.phase === 'failed' && report.staleReloaded && staleReloadState === 'failed' && onStale ? <Pressable accessibilityRole="button" accessibilityLabel={t('Try again')} style={styles.undo}
        onPress={() => { onStale(); }}>
        <Text style={[styles.undoText, { color: theme.primary }]}>{t('Try again')}</Text>
      </Pressable> : null}
      {report.phase === 'saved' ? <Pressable accessibilityRole="button" accessibilityLabel={t('Undo')} style={styles.undo}
        onPress={() => { void change(report.field, report.previous, report.previousText, true, { previous: report.value, previousText: report.valueText, expectedUpdatedAt: report.savedUpdatedAt }); }}>
        <Text style={[styles.undoText, { color: theme.primary }]}>{t('Undo')}</Text>
      </Pressable> : null}
    </View> : null}
    <BottomSheet open={open !== null} title={open ? fieldName(open, t) : ''} onClose={() => { openedUpdatedAt.current = undefined; setOpen(null); }} returnFocusRef={opener} testID="task-field-sheet">
      <View style={styles.sheetBody}>
        <Text style={[styles.eyebrow, { color: theme.mutedForeground }]} numberOfLines={1}>{task.title}</Text>
        {open === 'status' ? STATUS_CHOICES.map((value) => choice(value, statusText(value), value, task.status === value)) : null}
        {open === 'priority' ? PRIORITY_CHOICES.map((value) => choice(value, priorityText(value), value, task.priority === value)) : null}
        {open === 'assignee' ? people.status === 'loading' ? <Text accessibilityLiveRegion="polite" style={{ color: theme.mutedForeground }}>{t('Loading people…')}</Text>
          : people.status === 'failed' ? <Text accessibilityRole="alert" style={{ color: theme.destructive }}>{t('People could not be loaded. Close and try again.')}</Text>
            : people.status === 'several' ? <Text style={{ color: theme.foreground }}>{t('This task has several assignees. Open the task to change them.')}</Text>
              : <>
                {choice('none', t('Unassigned'), null, !assignedID)}
                {people.people.map((person) => choice(person.id, person.label, person.id, assignedID === person.id, person.label))}
              </> : null}
        {open === 'due' ? <>
          {/* Tooling ledger 1528: one Clear in this sheet, Clear due date, which clears the task's date at once. */}
          <DateField label={t('Due date')} title={t('Due date')} value={date} onChange={setDate} clearable={false} fallback={<>
            <Text style={[styles.label, { color: theme.foreground }]}>{t('Due date (YYYY-MM-DD)')}</Text>
            <TextInput accessibilityLabel={t('Due date (YYYY-MM-DD)')} value={date} onChangeText={setDate} placeholder="2026-12-31" placeholderTextColor={theme.quietForeground}
              autoCapitalize="none" autoCorrect={false} keyboardType="numbers-and-punctuation" keyboardAppearance={theme.appearance} selectionColor={theme.primary}
              style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
          </>} />
          <Button label={t('Save date')} variant="secondary" disabled={!dateOk} disabledReason={t('Enter the date as YYYY-MM-DD.')} onPress={() => choose(date.trim())} />
          {task.dueDate ? choice('clear', t('Clear due date'), null, false) : null}
        </> : null}
      </View>
    </BottomSheet>
  </View>;
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  chipLine: { flexDirection: 'row' },
  chip: { minHeight: minimumTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: STATUS_PILL_EDGE_WIDTH },
  chipText: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  row: { minHeight: minimumTouchTarget, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  rowLabel: { fontSize: 15, lineHeight: 20 },
  rowValue: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1 },
  rowValueText: { flexShrink: 1, fontSize: 16, lineHeight: 22, ...typeface.control },
  glyph: { fontSize: 18, lineHeight: 22, ...typeface.controlStrong },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  field: { minHeight: minimumTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, maxWidth: '100%' },
  fieldText: { fontSize: 14, lineHeight: 19, ...typeface.control },
  report: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  reportText: { flexShrink: 1, fontSize: 14, lineHeight: 19 },
  failed: { ...typeface.controlStrong },
  undo: { minHeight: minimumTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.sm },
  undoText: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  eyebrow: { fontSize: 13, lineHeight: 18 },
  sheetBody: { gap: spacing.sm },
  choice: { minHeight: minimumTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  choiceText: { fontSize: 16, lineHeight: 22 },
  label: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  input: { minHeight: minimumTouchTarget, paddingHorizontal: spacing.sm, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, fontSize: 16 },
});

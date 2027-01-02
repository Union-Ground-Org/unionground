// My work as one list, by when it is due, in quiet rows (#13579 area 1). The
// Work tab's List view: the person's tasks and cases in Overdue, Today, This
// week, Later, No date and Done, each folding with a count, Done folded at
// first, and Earliest date passed after Overdue when a case needs it (#16584), rows separated by lines (standards 2.12). Today and This week follow
// the person's own time zone. The check circle completes a task with Undo
// (W11) and shows only where the server will accept it (W1). Area 2 adds the
// person's forms to finish, open reminders, votes not yet cast and coming
// appointments, each row naming its kind and opening its kind's screen. The
// rows are the shared work row (src/components/WorkRow.tsx, ledger 1494), the
// same part Search draws its results with.
import { CaseStepNamesNotice } from '../components/CaseStepNamesNotice';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import { Text } from '../components/Text';
import { Body, Button, StateMessage, StatusPill } from '../components/ui';
import { useWorkRowMark, WorkRowContent, WorkRowKindMark, WorkRowList, workRowEdge, workRowStyles } from '../components/WorkRow';
import { keepDayHalves } from '../lib/lineBreaks';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import {
  MY_WORK_FAILED_KIND_WORDS, MY_WORK_KIND_WORDS, MY_WORK_TASK_FAILURE_WORDS, MY_WORK_TASK_UNCONFIRMED_WORDS, canChangeTaskStatus, myWorkAssignee, myWorkDueLabel, myWorkEarliest, myWorkHref, myWorkInitials, myWorkRowToday, myWorkUncounted, myWorkSections, myWorkStatusTone, myWorkStatusWord,
  type MyWorkGroupKey, type MyWorkRow,
} from '../lib/myWorkList';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import type { MemberCase } from '../models/member';
import { haptics } from '../services/haptics';
import { setMyWorkTaskStatus, type MyWorkTask, type MyWorkTaskStatus } from '../services/myWorkTasks';
import { taskEditFailure, taskSaveUnconfirmed } from '../services/taskEditing';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { workDisplaySpec, type WorkProperty } from '../lib/workDisplay';
import { useMyWork, type MyWork } from './useMyWork';

const DetailSheet = lazy(async () => ({ default: (await import('../components/BottomSheet')).BottomSheet }));

const ALL_DETAILS: readonly WorkProperty[] = workDisplaySpec.properties;

const UNDO_MS = 8_000;

const GROUP_LABELS = {
  overdue: 'Overdue', earliest: 'Earliest date passed', today: 'Today', week: 'This week', later: 'Later', none: 'No date', done: 'Done',
} satisfies Record<MyWorkGroupKey, NativeUiKey>;


type Undo = { task: MyWorkTask; previous: MyWorkTaskStatus; until: number };

// #13570: `showDone` and `shows` are the person's Display choice (Show Done,
// and which of a row's kind and place line, due day and priority arrow show).
// Grouping and order stay as the one list rules.
// `work` is the page's read with its filters applied (WorkScreen, #13579 area
// 3); without it the list reads the person's own work itself. `chapter` marks
// the chapter's tasks, which carry their person's initials; `filtered` says a
// text filter (Saved filters) narrowed them.
export function MyWorkList({ cases, showDone = true, shows = ALL_DETAILS, work, chapter = false, filtered = false }: { cases: readonly MemberCase[]; showDone?: boolean; shows?: readonly WorkProperty[]; work?: MyWork; chapter?: boolean; filtered?: boolean }) {
  const { t, language, locale } = useNativeUi();
  const router = useRouter();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const { authorizedRoles, refresh, refreshing } = useApp();
  const announce = useAccessibilityAnnouncementQueue('my-work-list');
  const writer = useBusinessWriter();
  const canComplete = canChangeTaskStatus(authorizedRoles);
  const own = useMyWork(cases, work === undefined);
  const { rows, today, weekEnd, loading, failedReads, personalClockFailed, retry, replaceTask } = work ?? own;

  const [detailKey, setDetailKey] = useState<string | null>(null);
  const detail = rows.find((row) => 'personal' in row && row.key === detailKey);
  useEffect(() => {
    if (!detail) setDetailKey(null);
  }, [detail]);

  const [folded, setFolded] = useState<Record<MyWorkGroupKey, boolean>>({ overdue: false, earliest: false, today: false, week: false, later: false, none: false, done: true });
  const [busy, setBusy] = useState<string | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!undo) return undefined;
    const timer = setTimeout(() => setUndo(null), Math.max(0, undo.until - Date.now()));
    return () => clearTimeout(timer);
  }, [undo]);

  const sections = myWorkSections(rows, today, weekEnd).filter((section) => section.rows.length > 0 && (showDone || section.key !== 'done'));

  const writeStatus = useCallback(async (task: MyWorkTask, status: MyWorkTaskStatus, onSaved: (saved: MyWorkTask) => void) => {
    if (busy) return;
    setBusy(task.id);
    setMessage(null);
    // The row moves at once; a refusal puts it back and says why in words.
    replaceTask({ ...task, status, doneAt: status === 'done' ? new Date().toISOString() : null });
    try {
      const saved = await setMyWorkTaskStatus(writer, task, status);
      replaceTask(saved);
      onSaved(saved);
    } catch (error) {
      replaceTask(task);
      const failure = taskEditFailure(error);
      // #17272: a change whose answer was lost may be stored, so the list is read again.
      const unconfirmed = taskSaveUnconfirmed(error);
      const words = t(unconfirmed ? MY_WORK_TASK_UNCONFIRMED_WORDS : MY_WORK_TASK_FAILURE_WORDS[failure]);
      setMessage(words);
      announce(words);
      if (unconfirmed || failure === 'changed') retry();
    } finally {
      setBusy(null);
    }
  }, [announce, busy, replaceTask, retry, t, writer]);

  const complete = useCallback((task: MyWorkTask) => {
    void haptics.select();
    void writeStatus(task, 'done', (saved) => {
      setUndo({ task: saved, previous: task.status, until: Date.now() + UNDO_MS });
      // The line on the page names the task; said, it does not.
      announce(t('{title} is done.', { title: t('This task') }));
    });
  }, [announce, t, writeStatus]);

  const undoComplete = useCallback(() => {
    if (!undo) return;
    const { task, previous } = undo;
    setUndo(null);
    void writeStatus(task, previous, () => announce(t('{title} is back on your list.', { title: t('This task') })));
  }, [announce, t, undo, writeStatus]);

  const open = (row: MyWorkRow) => {
    void haptics.select();
    if ('personal' in row) setDetailKey(row.key);
    else router.push(myWorkHref(row));
  };

  const dueWords = { today: t('Today'), tomorrow: t('Tomorrow') };
  const kindWord = (row: MyWorkRow) => t(MY_WORK_KIND_WORDS[row.kind]);
  const titleLines = fontScale >= 1.35 ? undefined : 1;
  const mark = useWorkRowMark(styles.initialsText.fontSize, styles.initialsText.lineHeight);

  const renderRow = (row: MyWorkRow, first: boolean) => {
    const kind = kindWord(row);
    const metaLine = row.place ? `${kind} · ${row.place}` : kind;
    const rowToday = myWorkRowToday(row, today);
    const due = row.due && shows.includes('due') ? myWorkDueLabel(row.due, rowToday, weekEnd, locale, dueWords, myWorkUncounted(row)) : null;
    const past = !row.done && row.due !== null && row.due < rowToday;
    const earliest = due && myWorkEarliest(row) ? t('Earliest filing date {date}', { date: due }) : null;
    // #16888: the law's date can be counted from the day the case was opened.
    const confirm = earliest ? t('Estimate. Confirm it with the committee today.') : null;
    const qualified = earliest ?? (due && row.kind === 'case' && row.estimate ? t('Estimated filing deadline {date}', { date: due }) : null);
    const late = past && !earliest;
    // Amber needs its own soft fill under a finger: on the ordinary pressed grey it is below 4.5:1 (2.8).
    const pressedFill = earliest && past ? theme.statusDueSoft : theme.muted;
    const status = myWorkStatusWord(row);
    const statusTone = myWorkStatusTone(row);
    const priority = shows.includes('priority') ? row.priority : null;
    const priorityWord = priority === 'high' ? t('High priority') : priority === 'low' ? t('Low priority') : priority === 'medium' ? t('Normal priority') : null;
    const showCircle = row.kind === 'task' && canComplete;
    const showPlace = shows.includes('place');
    const assignee = myWorkAssignee(row);
    const initials = assignee === undefined ? null : myWorkInitials(assignee);
    // A reminder without a source title uses its localized kind as the visible title.
    const spokenTitle = row.kind === 'reminder' && row.title === kind ? null : row.title;
    const label = [row.kind === 'case' ? `${kind} ${row.item.reference}` : kind, spokenTitle, showPlace ? row.place : null, status ? t(status) : null, past && qualified ? t(earliest ? 'Earliest date passed' : 'Urgent') : null, qualified ?? (due ? (late ? t('Overdue, was due {when}', { when: due }) : t('Due {when}', { when: due })) : null), confirm, priorityWord, assignee === undefined ? null : assignee ? t('Assigned to {name}', { name: assignee }) : t('Unassigned'), row.done ? t('Done') : null]
      .filter(Boolean).join(', ');
    return (
      <View key={row.key} style={[workRowStyles.row, workRowEdge(first, theme.border)]}>
        {row.kind === 'task' && row.done ? (
          // A finished task's mark is not a control: Undo is the way back.
          <View style={workRowStyles.lead} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Ionicons name="checkmark-circle" size={24} color={theme.statusOk} />
          </View>
        ) : showCircle && row.kind === 'task' ? (
          // A press while another write is in flight is ignored (writeStatus).
          <Pressable
            testID={`my-work-check-${row.task.id}`}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: false, busy: busy === row.task.id }}
            accessibilityLabel={t('Mark {title} done', { title: row.title })}
            onPress={() => complete(row.task)}
            style={workRowStyles.lead}
          >
            <Ionicons name="ellipse-outline" size={24} color={theme.mutedForeground} accessibilityElementsHidden importantForAccessibility="no" />
          </Pressable>
        ) : (
          <WorkRowKindMark mark={kind.slice(0, 1).toUpperCase()} />
        )}
        <Pressable
          testID={`my-work-row-${row.key}`}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={t('Opens it')}
          onPress={() => open(row)}
          style={({ pressed }) => [workRowStyles.rowBody, pressed ? { backgroundColor: pressedFill } : null]}
        >
          <WorkRowContent
            title={row.title}
            meta={showPlace ? keepDayHalves(metaLine) : null}
            note={qualified ? { text: confirm ? `${qualified}\n${confirm}` : qualified, color: earliest && past ? theme.statusDue : late ? theme.statusDanger : theme.mutedForeground } : null}
            done={row.done}
            titleLines={titleLines}
            end={(
              <>
                {initials ? <View style={[styles.initials, mark.initials, { backgroundColor: theme.muted }]}><Text allowFontScaling={mark.letter.allowFontScaling} style={[styles.initialsText, mark.letter.style, { color: theme.mutedForeground }]}>{initials}</Text></View> : null}
                {/* Ledger 1514 (standards 2.8): a word on its own tone, not one colour for every state. */}
                {status && statusTone ? <StatusPill label={t(status)} tone={statusTone} /> : null}
                {due && !qualified ? <Text style={[styles.due, { color: late ? theme.statusDanger : theme.mutedForeground }]}>{due}</Text> : null}
                {priority === 'high' ? <Ionicons testID="my-work-priority-high" name="arrow-up" size={16} color={theme.statusDanger} accessibilityElementsHidden importantForAccessibility="no" /> : null}
                {priority === 'medium' ? <Ionicons testID="my-work-priority-medium" name="remove" size={16} color={theme.mutedForeground} accessibilityElementsHidden importantForAccessibility="no" /> : null}
                {priority === 'low' ? <Ionicons testID="my-work-priority-low" name="arrow-down" size={16} color={theme.statusInfo} accessibilityElementsHidden importantForAccessibility="no" /> : null}
              </>
            )}
          />
        </Pressable>
      </View>
    );
  };

  if (sections.length === 0 && !loading && failedReads.length === 0) {
    if (chapter && filtered) return <StateMessage title={t('No matching tasks')} body={t('Clear the filter to see every task.')} />;
    return chapter
      ? <StateMessage title={t('No campaign tasks')} body={t('Tasks for the campaign will appear here.')} />
      : <StateMessage title={t('Nothing to do')} body={t('Your tasks, issues, forms, reminders, votes and one-on-ones will appear here.')} />;
  }

  return (
    <View style={styles.list} testID="my-work-list">
      {detail ? (
        <Suspense fallback={null}>
          <DetailSheet open title={t('Personal reminder')} onClose={() => setDetailKey(null)}>
            <Body>{detail.title}</Body>
            <Body>{detail.place}</Body>
          </DetailSheet>
        </Suspense>
      ) : null}
      {undo ? (
        // It names the task: no live region, or TalkBack could say it. The queue says it without the title.
        <View style={[styles.undoBar, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Body style={styles.undoText}>{t('{title} is done.', { title: undo.task.title })}</Body>
          <Button label={t('Undo')} variant="secondary" busy={busy !== null} onPress={undoComplete} />
        </View>
      ) : null}
      {message ? <View accessibilityLiveRegion="polite"><Body style={{ color: theme.statusDanger }}>{message}</Body></View> : null}
      {loading ? <Body muted>{t('Loading your work…')}</Body> : null}
      <CaseStepNamesNotice cases={rows.flatMap((row) => row.kind === 'case' && !row.done ? [row.item] : [])} language={language} busy={refreshing} onRetry={() => refresh('user-refresh')} />
      {failedReads.length > 0 ? (
        <View style={styles.readFailed} accessibilityLiveRegion="polite">
          <Body>{t('Some of your work could not be loaded: {kinds}. Everything else is shown below.', { kinds: failedReads.map((key) => t(MY_WORK_FAILED_KIND_WORDS[key])).join(', ') })}</Body>
          {personalClockFailed ? <Body>{t('Your home time zone could not be loaded.')}</Body> : null}
          <Button label={t('Try again')} variant="secondary" onPress={retry} />
        </View>
      ) : null}
      {sections.map((section) => {
        const isFolded = folded[section.key];
        const heading = t(GROUP_LABELS[section.key]);
        return (
          <View key={section.key} style={styles.section}>
            <Pressable
              testID={`my-work-group-${section.key}`}
              accessibilityRole="button"
              accessibilityState={{ expanded: !isFolded }}
              accessibilityLabel={`${heading}, ${section.rows.length}`}
              onPress={() => { void haptics.select(); setFolded((current) => ({ ...current, [section.key]: !current[section.key] })); }}
              style={styles.groupHead}
            >
              <Ionicons name={isFolded ? 'chevron-forward' : 'chevron-down'} size={16} color={theme.mutedForeground} accessibilityElementsHidden importantForAccessibility="no" />
              <Text style={[styles.groupLabel, { color: section.key === 'overdue' ? theme.statusDanger : theme.foreground }]}>{heading}</Text>
              <View style={[styles.countPill, { backgroundColor: section.key === 'overdue' ? theme.statusDangerSoft : theme.muted }]}>
                <Text style={[styles.countText, { color: section.key === 'overdue' ? theme.statusDanger : theme.mutedForeground }]}>{section.rows.length}</Text>
              </View>
            </Pressable>
            {isFolded ? null : (
              <WorkRowList>
                {section.rows.map((row, index) => renderRow(row, index === 0))}
              </WorkRowList>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md },
  section: { gap: spacing.xs },
  groupHead: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  groupLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong, flexShrink: 1 },
  countPill: { borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  countText: { fontSize: 12, lineHeight: 16, ...typeface.controlStrong },
  due: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  initials: { minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  initialsText: { fontSize: 11, lineHeight: 14, ...typeface.controlStrong },
  undoBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.lg, padding: spacing.md },
  undoText: { flexShrink: 1 },
  readFailed: { gap: spacing.sm },
});

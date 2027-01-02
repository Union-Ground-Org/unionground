// The board in the phone's My work (record #13660).
// It shows the person's tasks and cases by stage, one column
// at a time at full width, with the stages named across the top, each with its
// count; a sideways swipe or a tap on a stage's name changes the column. A card
// is the list's quiet row as a card. A task card moves two ways, for a person
// the server lets change a task's status (W1, W13): press and hold lifts it to
// drag onto a stage's name (every stage is named on screen, so a held card
// reaches each one), and its menu opens Move to in the shared bottom sheet, so
// no move needs a drag. A move shows Saved with an Undo (W11); one that fails
// goes back and says why. A case does not move here: its step changes on the
// case screen (#13178). Forms, reminders, votes and appointments have no stage
// and stay in the list; the board says how many. The rows and reads are the
// list's own (useMyWork), so a failed read is named, never shown as an empty
// board.
import { CaseStepNamesNotice } from '../components/CaseStepNamesNotice';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { BottomSheet } from '../components/BottomSheet';
import { Text } from '../components/Text';
import { Body, Button } from '../components/ui';
import { useWorkRowMark } from '../components/WorkRow';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import {
  MY_WORK_STAGES, MY_WORK_STAGE_WORDS, myWorkColumns, myWorkFirstStage, myWorkNeighbourStage, myWorkOffBoard, myWorkStageAt,
  type MyWorkStage, type StageRect,
} from '../lib/myWorkBoard';
import {
  MY_WORK_FAILED_KIND_WORDS, MY_WORK_KIND_WORDS, MY_WORK_TASK_FAILURE_WORDS, MY_WORK_TASK_UNCONFIRMED_WORDS, canChangeTaskStatus, myWorkAssignee, myWorkDueLabel, myWorkEarliest, myWorkHref, myWorkInitials, myWorkRowToday, myWorkUncounted,
  type MyWorkRow,
} from '../lib/myWorkList';
import { useNativeUi } from '../lib/useNativeUi';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { workDisplaySpec, type WorkProperty } from '../lib/workDisplay';
import type { MemberCase } from '../models/member';
import { haptics } from '../services/haptics';
import { setMyWorkTaskStatus, type MyWorkTask } from '../services/myWorkTasks';
import { taskEditFailure, taskSaveUnconfirmed } from '../services/taskEditing';
import { useApp } from '../state/AppProvider';
import { level2 } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { useMyWork, type MyWork } from './useMyWork';

const ALL_DETAILS: readonly WorkProperty[] = workDisplaySpec.properties;
const UNDO_MS = 8_000;
// A hold this long lifts a card; a finger that moves sooner scrolls or swipes.
export const BOARD_HOLD_MS = 350;
// A sideways swipe this far changes the column.
export const BOARD_SWIPE_DISTANCE = 48;

type Undo = { task: MyWorkTask; previous: MyWorkStage; stage: MyWorkStage; until: number };
type Held = { task: MyWorkTask; title: string; meta: string };

// `work` is the page's read with its filters applied (WorkScreen, #13579 area
// 3); without it the board reads the person's own work itself.
export function MyWorkBoard({ cases, showDone = true, shows = ALL_DETAILS, work, stageSelection }: {
  cases: readonly MemberCase[];
  showDone?: boolean;
  shows?: readonly WorkProperty[];
  work?: MyWork;
  /** #13762: Work shares the visible column with the add sheet. */
  stageSelection?: { stage: MyWorkStage; onSelect: (stage: MyWorkStage) => void };
}) {
  const { t, language, locale } = useNativeUi();
  const router = useRouter();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const { authorizedRoles, refresh, refreshing } = useApp();
  const announce = useAccessibilityAnnouncementQueue('my-work-board');
  const writer = useBusinessWriter();
  const canMove = canChangeTaskStatus(authorizedRoles);
  const own = useMyWork(cases, work === undefined);
  const { rows, today, weekEnd, loading, failedReads, retry, replaceTask } = work ?? own;

  const columns = useMemo(() => myWorkColumns(rows), [rows]);
  const [chosen, setChosen] = useState<MyWorkStage | null>(null);
  const stage = stageSelection?.stage ?? chosen ?? myWorkFirstStage(columns, showDone);
  const column = columns.find((entry) => entry.stage === stage) ?? { stage, rows: [] };
  const offBoard = myWorkOffBoard(rows);

  const [busy, setBusy] = useState<string | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [moving, setMoving] = useState<MyWorkTask | null>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const [over, setOver] = useState<MyWorkStage | null>(null);

  const stageWord = useCallback((value: MyWorkStage) => t(MY_WORK_STAGE_WORDS[value]), [t]);

  useEffect(() => {
    if (!undo) return undefined;
    const timer = setTimeout(() => setUndo(null), Math.max(0, undo.until - Date.now()));
    return () => clearTimeout(timer);
  }, [undo]);

  // The same write and refusal words as the list's check circle (taskEditing.ts).
  const writeStatus = useCallback(async (task: MyWorkTask, next: MyWorkStage, onSaved: (saved: MyWorkTask) => void) => {
    if (busy) return;
    setBusy(task.id);
    setMessage(null);
    // The card moves at once; a refusal puts it back and says why in words.
    replaceTask({ ...task, status: next, doneAt: next === 'done' ? new Date().toISOString() : null });
    try {
      const saved = await setMyWorkTaskStatus(writer, task, next);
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

  const move = useCallback((task: MyWorkTask, next: MyWorkStage) => {
    if (next === task.status) return;
    void haptics.select();
    void writeStatus(task, next, (saved) => {
      setUndo({ task: saved, previous: task.status, stage: next, until: Date.now() + UNDO_MS });
      // The line on the page names the task; said, it does not.
      announce(t('{title} moved to {stage}. Saved.', { title: t('This task'), stage: stageWord(next) }));
    });
  }, [announce, stageWord, t, writeStatus]);

  const undoMove = useCallback(() => {
    if (!undo) return;
    const { task, previous } = undo;
    setUndo(null);
    void writeStatus(task, previous, () => announce(t('{title} is back in {stage}.', { title: t('This task'), stage: stageWord(previous) })));
  }, [announce, stageWord, t, undo, writeStatus]);

  const selectStage = stageSelection?.onSelect ?? setChosen;
  const choose = useCallback((next: MyWorkStage) => {
    void haptics.select();
    selectStage(next);
  }, [selectStage]);

  // Where each stage's name sits on screen, measured when a card is lifted,
  // and where the board sits, so the lifted card follows the finger.
  const stageRefs = useRef(new Map<MyWorkStage, View>());
  const rects = useRef<StageRect[]>([]);
  const boardRef = useRef<View>(null);
  const origin = useRef({ x: 0, y: 0 });
  const lift = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const overRef = useRef<MyWorkStage | null>(null);
  const heldRef = useRef<MyWorkTask | null>(null);

  const measure = useCallback(() => {
    rects.current = [];
    for (const [key, view] of stageRefs.current) {
      view.measureInWindow((x, y, width, height) => {
        rects.current = [...rects.current.filter((rect) => rect.stage !== key), { stage: key, x, y, width, height }];
      });
    }
    boardRef.current?.measureInWindow((x, y) => { origin.current = { x, y }; });
  }, []);

  const pointAt = useCallback((x: number, y: number) => {
    // The lifted card keeps the board's width and follows the finger up and down.
    lift.setValue({ x: 0, y: y - origin.current.y - minimumTouchTarget / 2 });
    const next = myWorkStageAt(rects.current, x, y);
    if (next !== overRef.current) {
      overRef.current = next;
      setOver(next);
      if (next) void haptics.select();
    }
  }, [lift]);

  const drop = useCallback(() => {
    const target = overRef.current;
    const task = heldRef.current;
    overRef.current = null;
    heldRef.current = null;
    setOver(null);
    setHeld(null);
    if (task && target) move(task, target);
  }, [move]);

  // A sideways swipe on the column moves to the stage beside it.
  const swipe = useMemo(() => Gesture.Pan()
    .runOnJS(true)
    .activeOffsetX([-24, 24])
    .failOffsetY([-12, 12])
    .onEnd((event) => {
      if (Math.abs(event.translationX) < BOARD_SWIPE_DISTANCE) return;
      const next = myWorkNeighbourStage(stage, event.translationX < 0 ? 1 : -1);
      if (next) choose(next);
    }), [choose, stage]);

  const dueWords = { today: t('Today'), tomorrow: t('Tomorrow') };
  const titleLines = fontScale >= 1.35 ? undefined : 1;
  const mark = useWorkRowMark(styles.initialsText.fontSize, styles.initialsText.lineHeight);

  const renderCard = (row: MyWorkRow) => {
    const kind = t(MY_WORK_KIND_WORDS[row.kind]);
    const showPlace = shows.includes('place');
    const meta = row.place ? `${kind} · ${row.place}` : kind;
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
    const priority = shows.includes('priority') ? row.priority : null;
    const priorityWord = priority === 'high' ? t('High priority') : priority === 'low' ? t('Low priority') : priority === 'medium' ? t('Normal priority') : null;
    const task = row.kind === 'task' && canMove ? row.task : null;
    // Under Chapter a card names its person by initials (#13579 area 3).
    const assignee = myWorkAssignee(row);
    const initials = assignee === undefined ? null : myWorkInitials(assignee);
    const label = [row.kind === 'case' ? `${kind} ${row.item.reference}` : kind, row.title, showPlace ? row.place : null, past && qualified ? t(earliest ? 'Earliest date passed' : 'Urgent') : null, qualified ?? (due ? (late ? t('Overdue, was due {when}', { when: due }) : t('Due {when}', { when: due })) : null), confirm, priorityWord, assignee === undefined ? null : assignee ? t('Assigned to {name}', { name: assignee }) : t('Unassigned')]
      .filter(Boolean).join(', ');
    const lifted = held !== null && task !== null && held.task.id === task.id;
    const body = (
      <Pressable
        testID={`my-work-card-${row.key}`}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={t('Opens it')}
        accessibilityActions={task ? [{ name: 'activate' }, { name: 'move', label: t('Move to') }] : undefined}
        onAccessibilityAction={task ? (event) => { if (event.nativeEvent.actionName === 'move') setMoving(task); else router.push(myWorkHref(row)); } : undefined}
        onPress={() => { void haptics.select(); router.push(myWorkHref(row)); }}
        style={({ pressed }) => [styles.cardBody, pressed ? { backgroundColor: pressedFill } : null]}
      >
        <View style={styles.cardText}>
          <Text numberOfLines={titleLines} style={[styles.cardTitle, row.done ? styles.cardTitleDone : null, { color: row.done ? theme.mutedForeground : theme.cardForeground }]}>{row.title}</Text>
          {showPlace ? <Text numberOfLines={titleLines} style={[styles.cardMeta, { color: theme.mutedForeground }]}>{meta}</Text> : null}
          {qualified ? <Text style={[styles.due, { color: earliest && past ? theme.statusDue : late ? theme.statusDanger : theme.mutedForeground }]}>{confirm ? `${qualified}\n${confirm}` : qualified}</Text> : null}
        </View>
        <View style={styles.cardEnd}>
          {initials ? <View style={[styles.initials, mark.initials, { backgroundColor: theme.muted }]}><Text allowFontScaling={mark.letter.allowFontScaling} style={[styles.initialsText, mark.letter.style, { color: theme.mutedForeground }]}>{initials}</Text></View> : null}
          {due && !qualified ? <Text style={[styles.due, { color: late ? theme.statusDanger : theme.mutedForeground }]}>{due}</Text> : null}
          {priority === 'high' ? <Ionicons testID="my-work-card-priority-high" name="arrow-up" size={16} color={theme.statusDanger} accessibilityElementsHidden importantForAccessibility="no" /> : null}
          {priority === 'medium' ? <Ionicons testID="my-work-card-priority-medium" name="remove" size={16} color={theme.mutedForeground} accessibilityElementsHidden importantForAccessibility="no" /> : null}
          {priority === 'low' ? <Ionicons testID="my-work-card-priority-low" name="arrow-down" size={16} color={theme.statusInfo} accessibilityElementsHidden importantForAccessibility="no" /> : null}
        </View>
      </Pressable>
    );
    return (
      <View key={row.key} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, opacity: lifted ? 0.4 : 1 }]}>
        {task ? (
          <GestureDetector gesture={holdToDrag(task, row.title, meta)}>
            <View testID={`my-work-grip-${task.id}`} style={styles.cardGrip}>{body}</View>
          </GestureDetector>
        ) : body}
        {task ? (
          <Pressable
            testID={`my-work-card-menu-${task.id}`}
            accessibilityRole="button"
            accessibilityLabel={t('Move {title} to another stage', { title: row.title })}
            onPress={() => { void haptics.select(); setMoving(task); }}
            style={styles.menuButton}
          >
            <Ionicons name="ellipsis-horizontal" size={20} color={theme.mutedForeground} accessibilityElementsHidden importantForAccessibility="no" />
          </Pressable>
        ) : null}
      </View>
    );
  };

  // Press and hold lifts a task card; it follows the finger and drops on the
  // stage name it is over. A finger that moves before the hold scrolls.
  function holdToDrag(task: MyWorkTask, title: string, meta: string) {
    return Gesture.Pan()
      .runOnJS(true)
      .activateAfterLongPress(BOARD_HOLD_MS)
      .onStart((event) => {
        measure();
        void haptics.select();
        setMessage(null);
        heldRef.current = task;
        setHeld({ task, title, meta });
        pointAt(event.absoluteX, event.absoluteY);
      })
      .onUpdate((event) => pointAt(event.absoluteX, event.absoluteY))
      .onEnd(() => drop())
      .onFinalize(() => {
        // A drag the system cancelled drops nothing.
        overRef.current = null;
        heldRef.current = null;
        setOver(null);
        setHeld(null);
      });
  }

  const stageRow = (
    <View style={styles.stages} accessibilityRole="tablist" accessibilityLabel={t('Stages')}>
      {MY_WORK_STAGES.map((value) => {
        const count = columns.find((entry) => entry.stage === value)?.rows.length ?? 0;
        const hidden = value === 'done' && !showDone;
        const selected = value === stage;
        const target = held !== null && over === value;
        const word = stageWord(value);
        return (
          <Pressable
            key={value}
            ref={(view) => { if (view) stageRefs.current.set(value, view); else stageRefs.current.delete(value); }}
            testID={`my-work-stage-${value}`}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={hidden ? t('{stage}, hidden', { stage: word }) : `${word}, ${count}`}
            onPress={() => choose(value)}
            style={[
              styles.stage,
              { borderColor: target ? theme.primary : selected ? theme.foreground : theme.border, backgroundColor: target ? theme.secondary : selected ? theme.muted : theme.card },
            ]}
          >
            <Text style={[styles.stageWord, { color: theme.foreground }]}>{word}</Text>
            {hidden ? null : (
              <View style={[styles.countPill, { backgroundColor: selected ? theme.card : theme.muted }]}>
                <Text style={[styles.countText, { color: theme.mutedForeground }]}>{count}</Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );

  const doneHidden = stage === 'done' && !showDone;
  const shown = doneHidden ? [] : column.rows;

  return (
    <View ref={boardRef} style={styles.board} testID="my-work-board" accessibilityLabel={t('Your tasks and issues by stage')}>
      {undo ? (
        // It names the task: no live region, or TalkBack could say it. The queue says it without the title.
        <View style={[styles.undoBar, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Body style={styles.undoText}>{t('{title} moved to {stage}. Saved.', { title: undo.task.title, stage: stageWord(undo.stage) })}</Body>
          <Button label={t('Undo')} variant="secondary" busy={busy !== null} onPress={undoMove} />
        </View>
      ) : null}
      {message ? <View accessibilityLiveRegion="polite"><Body style={{ color: theme.statusDanger }}>{message}</Body></View> : null}
      {loading ? <Body muted>{t('Loading your work…')}</Body> : null}
      <CaseStepNamesNotice cases={rows.flatMap((row) => row.kind === 'case' && !row.done ? [row.item] : [])} language={language} busy={refreshing} onRetry={() => refresh('user-refresh')} />
      {failedReads.length > 0 ? (
        <View style={styles.readFailed} accessibilityLiveRegion="polite">
          <Body>{t('Some of your work could not be loaded: {kinds}. Everything else is shown below.', { kinds: failedReads.map((key) => t(MY_WORK_FAILED_KIND_WORDS[key])).join(', ') })}</Body>
          <Button label={t('Try again')} variant="secondary" onPress={retry} />
        </View>
      ) : null}
      {stageRow}
      {held ? <Body muted>{t('Drop it on a stage name to move it there.')}</Body> : null}
      <GestureDetector gesture={swipe}>
        <View style={styles.column} testID={`my-work-column-${stage}`}>
          {doneHidden ? <Body muted>{t('Finished work is hidden. Turn on Show Done in Display to see it.')}</Body> : null}
          {!doneHidden && shown.length === 0 && !loading ? <Body muted>{t('Nothing in {stage}.', { stage: stageWord(stage) })}</Body> : null}
          {shown.map(renderCard)}
        </View>
      </GestureDetector>
      {offBoard > 0 ? (
        <Body muted>{offBoard === 1
          ? t('One item in your list has no stage, so it is not on the board.')
          : t('{count} items in your list have no stage, so they are not on the board.', { count: offBoard })}</Body>
      ) : null}
      {held ? (
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.lifted, level2, { backgroundColor: theme.card, borderColor: theme.primary, transform: lift.getTranslateTransform() }]}
        >
          <Text numberOfLines={1} style={[styles.cardTitle, { color: theme.cardForeground }]}>{held.title}</Text>
          <Text numberOfLines={1} style={[styles.cardMeta, { color: theme.mutedForeground }]}>{held.meta}</Text>
        </Animated.View>
      ) : null}
      <BottomSheet open={moving !== null} title={t('Move to')} onClose={() => setMoving(null)} testID="my-work-move-sheet">
        {moving ? (
          <View style={styles.moveList}>
            <Body muted>{moving.title}</Body>
            {MY_WORK_STAGES.map((value) => {
              const current = value === moving.status;
              return (
                <Pressable
                  key={value}
                  testID={`my-work-move-${value}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: current }}
                  accessibilityLabel={stageWord(value)}
                  onPress={() => { const task = moving; setMoving(null); move(task, value); }}
                  style={({ pressed }) => [styles.moveRow, { borderColor: theme.border }, pressed ? { backgroundColor: theme.muted } : null]}
                >
                  <Text style={[styles.moveWord, { color: theme.foreground }]}>{stageWord(value)}</Text>
                  {current ? <Ionicons name="checkmark" size={20} color={theme.primary} accessibilityElementsHidden importantForAccessibility="no" /> : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  board: { gap: spacing.md },
  stages: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  stage: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.pill, paddingHorizontal: spacing.md },
  stageWord: { fontSize: 14, lineHeight: 19, ...typeface.controlStrong },
  countPill: { borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 1 },
  countText: { fontSize: 12, lineHeight: 16, ...typeface.controlStrong },
  column: { gap: spacing.sm, minHeight: minimumTouchTarget * 2 },
  card: { flexDirection: 'row', alignItems: 'stretch', borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.lg, overflow: 'hidden' },
  cardGrip: { flex: 1 },
  cardBody: { flex: 1, minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm, paddingLeft: spacing.md, paddingRight: spacing.sm },
  cardText: { flex: 1, gap: 2 },
  cardTitle: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  cardTitleDone: { textDecorationLine: 'line-through' },
  cardMeta: { fontSize: 13, lineHeight: 18, ...typeface.control },
  cardEnd: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 0 },
  due: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  initials: { minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  initialsText: { fontSize: 11, lineHeight: 14, ...typeface.controlStrong },
  menuButton: { width: minimumTouchTarget, minHeight: minimumTouchTarget, alignItems: 'center', justifyContent: 'center' },
  lifted: { position: 'absolute', left: 0, top: 0, right: 0, borderWidth: 1.5, borderRadius: radii.lg, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, gap: 2 },
  undoBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.lg, padding: spacing.md },
  undoText: { flexShrink: 1 },
  readFailed: { gap: spacing.sm },
  moveList: { gap: spacing.xs },
  moveRow: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.xs },
  moveWord: { fontSize: 16, lineHeight: 22, ...typeface.control },
});

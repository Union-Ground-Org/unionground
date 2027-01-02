// #13660: the board in the phone's My work : tasks
// and cases in columns by stage; the other kinds have no
// stage and stay in the list.
import { describe, expect, it } from 'vitest';
import type { MemberCase } from '../models/member';
import type { MyWorkTask } from '../services/myWorkTasks';
import { MY_WORK_STAGES, myWorkColumns, myWorkFirstStage, myWorkNeighbourStage, myWorkOffBoard, myWorkStage, myWorkStageAt, type StageRect } from './myWorkBoard';
import { caseRow, taskRow } from './myWorkList';
import { formRow, voteRow } from './myWorkKinds';

const task = (id: string, extra: Partial<MyWorkTask> = {}): MyWorkTask => ({
  id, title: `Task ${id}`, status: 'to_do', priority: null, workstream: 'Committee members', dueDate: null, doneAt: null, updatedAt: '2026-12-01T14:00:00Z', ...extra,
});
const memberCase = (id: string, status: string, step = 'Step 2', stepLabel?: string): MemberCase => ({
  id, reference: `GR-${id}`, title: `Issue ${id}`, status, caseType: 'Pay', step, updatedAt: '2026-12-01T14:00:00Z', deadline: null, ulpDeadline: null,
  ...(stepLabel ? { stepLabel } : {}),
} as MemberCase);

describe('stages', () => {
  it('names the five stages in order', () => {
    expect(MY_WORK_STAGES).toEqual(['backlog', 'to_do', 'in_progress', 'needs_review', 'done']);
  });

  it('puts a task in its status, an issue in In progress, Review while at a review step, or Done once resolved, and the other kinds nowhere', () => {
    expect(myWorkStage(taskRow(task('a', { status: 'backlog' })))).toBe('backlog');
    expect(myWorkStage(taskRow(task('b', { status: 'needs_review' })))).toBe('needs_review');
    expect(myWorkStage(caseRow(memberCase('c', 'active'), 'Step 2'))).toBe('in_progress');
    expect(myWorkStage(caseRow(memberCase('d', 'active', 'step_2', 'Management review'), 'Management review'))).toBe('needs_review');
    expect(myWorkStage(caseRow(memberCase('e', 'resolved'), 'Pay'))).toBe('done');
    expect(myWorkStage(formRow({ id: 'f' }, 'Workplace issue report', 'Draft'))).toBeNull();
  });
});

describe('columns', () => {
  const rows = [
    taskRow(task('late', { dueDate: '2026-12-05', priority: 'low' })),
    taskRow(task('soon-high', { dueDate: '2026-12-10', priority: 'high' })),
    taskRow(task('soon-low', { dueDate: '2026-12-10', priority: 'low' })),
    taskRow(task('old-done', { status: 'done', doneAt: '2026-12-01T10:00:00Z' })),
    taskRow(task('new-done', { status: 'done', doneAt: '2026-12-08T10:00:00Z' })),
    caseRow(memberCase('open', 'active'), 'Step 2'),
    formRow({ id: 'f' }, 'Workplace issue report', 'Draft'),
    voteRow({ id: 'v', closesAt: '2026-12-11T22:00:00Z' }, 'Contract survey', 'Closes 5:00 PM EST', 'America/New_York'),
  ];

  it('keeps every stage, empty ones too, with the list\'s order inside each and the newest finished first in Done', () => {
    const columns = myWorkColumns(rows);
    expect(columns.map((column) => [column.stage, column.rows.map((row) => row.key)])).toEqual([
      ['backlog', []],
      ['to_do', ['task:late', 'task:soon-high', 'task:soon-low']],
      ['in_progress', ['case:open']],
      ['needs_review', []],
      ['done', ['task:new-done', 'task:old-done']],
    ]);
  });

  it('counts the list items the board leaves out', () => {
    expect(myWorkOffBoard(rows)).toBe(2);
  });

  it('opens on the first stage holding work, skipping Done when it is hidden', () => {
    const onlyDone = myWorkColumns([taskRow(task('d', { status: 'done', doneAt: '2026-12-08T10:00:00Z' }))]);
    expect(myWorkFirstStage(myWorkColumns(rows), true)).toBe('to_do');
    expect(myWorkFirstStage(onlyDone, true)).toBe('done');
    expect(myWorkFirstStage(onlyDone, false)).toBe('to_do');
    expect(myWorkFirstStage(myWorkColumns([]), true)).toBe('to_do');
  });
});

describe('moving between columns', () => {
  it('swipes to the stage beside, and stops at either end', () => {
    expect(myWorkNeighbourStage('to_do', 1)).toBe('in_progress');
    expect(myWorkNeighbourStage('to_do', -1)).toBe('backlog');
    expect(myWorkNeighbourStage('backlog', -1)).toBeNull();
    expect(myWorkNeighbourStage('done', 1)).toBeNull();
  });

  it('finds the stage name under a held card\'s finger', () => {
    const rects: StageRect[] = [
      { stage: 'to_do', x: 16, y: 200, width: 90, height: 48 },
      { stage: 'done', x: 120, y: 200, width: 70, height: 48 },
    ];
    expect(myWorkStageAt(rects, 150, 220)).toBe('done');
    expect(myWorkStageAt(rects, 20, 247)).toBe('to_do');
    expect(myWorkStageAt(rects, 110, 220)).toBeNull();
    expect(myWorkStageAt(rects, 150, 400)).toBeNull();
  });
});

// #13579 area 3: Mine | Chapter on the My work page, the Chapter view's text
// filter (the retired Chapter tasks screen's), and how long
// they hold.
import { afterEach, describe, expect, it } from 'vitest';
import type { MyWorkTask } from '../services/myWorkTasks';
import { filterCurrentWorkTasks } from '../services/workFilterPresets';
import { filterChapterRows, myWorkFiltersFor, resetMyWorkFilters, setMyWorkFilters } from './myWorkFilters';
import { formRow } from './myWorkKinds';
import { keepReadAssignee, myWorkAssignee, myWorkInitials, taskRow } from './myWorkList';
import { nativeTaskReference } from './taskDiscussions';

const CHAPTER = 'tv-transport-facilities';

const task = (id: string, extra: Partial<MyWorkTask> = {}): MyWorkTask => ({
  id, title: `Task ${id}`, status: 'to_do', priority: null, workstream: 'Committee members', dueDate: null, doneAt: null, updatedAt: '2026-12-01T14:00:00Z', ...extra,
});

afterEach(() => resetMyWorkFilters());

describe('the Campaign view\'s text filter', () => {
  const rows = [
    taskRow(task('a', { title: 'Book room 2', workstream: 'Meetings', taskNumber: 12 })),
    taskRow(task('b', { title: 'Post the swap list', status: 'in_progress' })),
    taskRow(task('c', { title: 'Call the shop floor', workstream: 'Organizing', status: 'done', doneAt: '2026-12-02T14:00:00Z' })),
  ];

  it('keeps every row with no filter', () => {
    expect(filterChapterRows(rows, '', CHAPTER)).toHaveLength(3);
    expect(filterChapterRows(rows, '   ', CHAPTER)).toHaveLength(3);
  });

  it('matches the title, the workstream, the status and the number, ignoring case', () => {
    expect(filterChapterRows(rows, 'ROOM', CHAPTER).map((row) => row.key)).toEqual([rows[0]!.key]);
    expect(filterChapterRows(rows, 'organizing', CHAPTER).map((row) => row.key)).toEqual([rows[2]!.key]);
    expect(filterChapterRows(rows, 'in_progress', CHAPTER).map((row) => row.key)).toEqual([rows[1]!.key]);
    expect(filterChapterRows(rows, '12', CHAPTER).map((row) => row.key)).toEqual([rows[0]!.key]);
    expect(filterChapterRows(rows, 'nothing like it', CHAPTER)).toEqual([]);
  });

  it('finds what the retired screen\'s filter found, so a saved filter still works', () => {
    const lived = rows.map((row) => row.kind === 'task'
      ? { id: row.task.id, identifier: nativeTaskReference(CHAPTER, row.task.taskNumber), title: row.task.title, workstream: row.task.workstream, status: row.task.status }
      : null).filter((value) => value !== null);
    for (const query of ['room', 'Meetings', 'done', 'the s', 'post the', '', 'TV-TRANSPORT-FACILITIES-12', 'transport', 'task', 'facilities-1']) {
      expect(filterChapterRows(rows, query, CHAPTER).map((row) => row.kind === 'task' ? row.task.id : row.key))
        .toEqual(filterCurrentWorkTasks(lived, query).map((entry) => entry.id));
    }
  });

  // Ledger 1700: a saved filter naming the task's reference (the chapter's id
  // and its number) or part of it finds what it found on the retired screen.
  it('matches the task reference, campaign and number, as the old screen did', () => {
    expect(filterChapterRows(rows, 'tv-transport-facilities-12', CHAPTER).map((row) => row.key)).toEqual([rows[0]!.key]);
    // A task with no number reads TASK, as nativeTaskReference names it.
    expect(filterChapterRows(rows, 'transport', CHAPTER).map((row) => row.key)).toEqual([rows[0]!.key]);
  });

  it('names each task by its own campaign when the read spans campaigns', () => {
    const other = taskRow(task('z', { title: 'Paint the hall', taskNumber: 4, chapterID: 'north-shop' }));
    expect(filterChapterRows([...rows, other], 'north-shop-4', CHAPTER).map((row) => row.key)).toEqual([other.key]);
  });

  it('never hides a row that is not a task', () => {
    const form = formRow({ id: 'f' }, 'Workplace issue report', 'Draft');
    expect(filterChapterRows([form], 'room', CHAPTER)).toEqual([form]);
  });
});

describe('the switch and filter in force', () => {
  it('start at Mine with no filter, hold for the visit, and belong to one person', () => {
    expect(myWorkFiltersFor('staff-a')).toEqual({ scope: 'mine', query: '', revision: 0 });
    setMyWorkFilters('staff-a', { scope: 'chapter' });
    setMyWorkFilters('staff-a', { query: 'room' });
    expect(myWorkFiltersFor('staff-a')).toEqual({ scope: 'chapter', query: 'room', revision: 0 });
    // Another person on the same phone starts again at Mine.
    expect(myWorkFiltersFor('staff-b')).toEqual({ scope: 'mine', query: '', revision: 0 });
    expect(myWorkFiltersFor(null)).toEqual({ scope: 'mine', query: '', revision: 0 });
    // A null person changes nothing.
    setMyWorkFilters(null, { scope: 'chapter' });
    expect(myWorkFiltersFor('staff-a').scope).toBe('chapter');
    // Nothing is kept past the app's life: a launch starts at Mine.
    resetMyWorkFilters();
    expect(myWorkFiltersFor('staff-a')).toEqual({ scope: 'mine', query: '', revision: 0 });
  });
});

describe('initials for the Campaign view', () => {
  it('takes the first letter of the first two names, and none for nobody', () => {
    expect(myWorkInitials('Ana María López')).toBe('AM');
    expect(myWorkInitials('luis')).toBe('L');
    expect(myWorkInitials('  ')).toBeNull();
    expect(myWorkInitials(null)).toBeNull();
  });

  // Ledger 1700: a save returns the whole row, assignee included; the list
  // keeps the assignee field its own read gave the row.
  it('keeps a saved task\'s assignee as the row\'s own read had it', () => {
    const saved = task('a', { status: 'done', assignee: 'Ana López' });
    expect(keepReadAssignee(saved, task('a'))).not.toHaveProperty('assignee');
    expect(keepReadAssignee(saved, task('a', { assignee: 'Rowan Pike' })).assignee).toBe('Rowan Pike');
    expect(keepReadAssignee(saved, task('a')).status).toBe('done');
  });

  it('names an assignee only on the campaign\'s rows', () => {
    expect(myWorkAssignee(taskRow(task('a', { assignee: 'Ana López' })))).toBe('Ana López');
    expect(myWorkAssignee(taskRow(task('a')))).toBeUndefined();
    expect(myWorkAssignee(formRow({ id: 'f' }, 'Workplace issue report', 'Draft'))).toBeUndefined();
  });
});

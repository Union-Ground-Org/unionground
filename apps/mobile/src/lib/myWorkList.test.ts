// #13579 area 1: My work's groups, row parts and order.
import { describe, expect, it, vi } from 'vitest';
import type { MemberCase } from '../models/member';
import type { MyWorkTask } from '../services/myWorkTasks';
import type { CaseNextDeadline } from './whatMattersShared';
import {
  caseDueDay, caseRow, myWorkClockLabel, myWorkDueLabel, myWorkGroup, myWorkScreenLocale, myWorkSections, myWorkStatusTone, myWorkStatusWord, myWorkToday, taskRow, weekEndDay,
} from './myWorkList';

const task = (extra: Partial<MyWorkTask> = {}): MyWorkTask => ({
  id: 'task-1', title: 'Call Luis about overtime', status: 'to_do', priority: 'medium', workstream: 'Night shift',
  dueDate: null, doneAt: null, updatedAt: '2026-12-01T14:00:00Z', ...extra,
});
const memberCase = (extra: Partial<MemberCase> = {}): MemberCase => ({
  id: 'case-1', reference: 'GR-2026-41960', title: 'Overtime denied, night shift', status: 'active', step: 'Step 2',
  updatedAt: '2026-12-01T14:00:00Z', deadline: null, ulpDeadline: null, ...extra,
} as MemberCase);

describe('weekEndDay', () => {
  it('ends a Monday-first week on Sunday', () => {
    expect(weekEndDay('2026-12-09', 1)).toBe('2026-12-13'); // Wednesday
    expect(weekEndDay('2026-12-13', 1)).toBe('2026-12-13'); // Sunday is the last day
    expect(weekEndDay('2026-12-14', 1)).toBe('2026-12-20'); // Monday starts a new week
  });

  it('follows the organization week start (Sunday-first ends on Saturday)', () => {
    expect(weekEndDay('2026-12-09', 7)).toBe('2026-12-12');
    expect(weekEndDay('2026-12-13', 7)).toBe('2026-12-19');
  });

  it('crosses a month and a year', () => {
    expect(weekEndDay('2026-12-30', 1)).toBe('2027-01-03');
  });
});

describe('myWorkToday', () => {
  it('is the calendar day in the person\'s own zone, not the device\'s', () => {
    const lateEvening = new Date('2026-12-10T03:30:00Z'); // 10:30 PM Dec 9 in New York
    expect(myWorkToday(lateEvening, 'America/New_York')).toBe('2026-12-09');
    expect(myWorkToday(lateEvening, 'Europe/London')).toBe('2026-12-10');
  });
});

describe('myWorkGroup', () => {
  const today = '2026-12-09';
  const weekEnd = '2026-12-13';
  it.each([
    ['2026-12-08', 'overdue'],
    ['2026-12-09', 'today'],
    ['2026-12-10', 'week'],
    ['2026-12-13', 'week'],
    ['2026-12-14', 'later'],
  ] as const)('puts a task due %s under %s', (dueDate, group) => {
    expect(myWorkGroup(taskRow(task({ dueDate })), today, weekEnd)).toBe(group);
  });

  it('puts a task without a date under No date, and a finished one under Done whatever its date', () => {
    expect(myWorkGroup(taskRow(task()), today, weekEnd)).toBe('none');
    expect(myWorkGroup(taskRow(task({ status: 'done', dueDate: '2026-12-01' })), today, weekEnd)).toBe('done');
  });

  it('puts every issue that is not active under Done', () => {
    expect(myWorkGroup(caseRow(memberCase({ status: 'resolved' }), 'Step 2'), today, weekEnd)).toBe('done');
    expect(myWorkGroup(caseRow(memberCase({ status: 'future_status' }), 'Step 2'), today, weekEnd)).toBe('done');
  });
});

describe('the row', () => {

  it('names where a task belongs by its workstream and an issue by its step', () => {
    expect(taskRow(task()).place).toBe('Night shift');
    expect(caseRow(memberCase(), 'Step 2').place).toBe('Step 2');
  });

  it('shows a status word only when it is not To do', () => {
    expect(myWorkStatusWord(taskRow(task()))).toBeNull();
    expect(myWorkStatusWord(taskRow(task({ status: 'backlog' })))).toBe('Backlog');
    expect(myWorkStatusWord(taskRow(task({ status: 'in_progress' })))).toBe('In progress');
    expect(myWorkStatusWord(taskRow(task({ status: 'needs_review' })))).toBe('Needs review');
    expect(myWorkStatusWord(caseRow(memberCase(), 'Step 2'))).toBeNull();
    expect(myWorkStatusWord(caseRow(memberCase({ step: 'review', stepLabel: 'Under review' } as Partial<MemberCase>), 'Under review'))).toBe('In review');
    expect(myWorkStatusWord(caseRow(memberCase({ status: 'resolved' }), 'Step 2'))).toBeNull();
    expect(myWorkStatusWord(caseRow(memberCase({ status: 'future_status' }), 'Step 2'))).toBe('Status unavailable');
  });

  // Tooling ledger 1514 (standards 2.8): each status word on its own tone,
  // from the tables the task and case screens use, never one colour for all.
  it('gives each status word its own tone', () => {
    expect(myWorkStatusTone(taskRow(task()))).toBeNull();
    expect(myWorkStatusTone(taskRow(task({ status: 'backlog' })))).toBe('neutral');
    expect(myWorkStatusTone(taskRow(task({ status: 'in_progress' })))).toBe('info');
    expect(myWorkStatusTone(taskRow(task({ status: 'needs_review' })))).toBe('due');
    expect(myWorkStatusTone(caseRow(memberCase(), 'Step 2'))).toBeNull();
    expect(myWorkStatusTone(caseRow(memberCase({ step: 'review', stepLabel: 'Under review' } as Partial<MemberCase>), 'Under review'))).toBe('info');
    expect(myWorkStatusTone(caseRow(memberCase({ status: 'future_status' }), 'Step 2'))).toBe('neutral');
  });

  it('says the due day as Today, Tomorrow, a weekday this week, or the date', () => {
    const words = { today: 'Today', tomorrow: 'Tomorrow' };
    expect(myWorkDueLabel('2026-12-09', '2026-12-09', '2026-12-13', 'en-US', words)).toBe('Today');
    expect(myWorkDueLabel('2026-12-10', '2026-12-09', '2026-12-13', 'en-US', words)).toBe('Tomorrow');
    expect(myWorkDueLabel('2026-12-11', '2026-12-09', '2026-12-13', 'en-US', words)).toBe('Fri');
    expect(myWorkDueLabel('2026-12-07', '2026-12-09', '2026-12-13', 'en-US', words)).toBe('Dec 7');
    expect(myWorkDueLabel('2027-01-04', '2026-12-09', '2026-12-13', 'en-US', words)).toBe('Jan 4, 2027');
    expect(myWorkDueLabel('2026-12-11', '2026-12-09', '2026-12-13', 'es-US', words)).toMatch(/^vie/);
  });
});

describe('myWorkSections', () => {
  it('orders a group by due day, then priority, then title, and Done newest first', () => {
    const rows = [
      taskRow(task({ id: 'b', title: 'B', dueDate: '2026-12-11', priority: 'low' })),
      taskRow(task({ id: 'a', title: 'A', dueDate: '2026-12-11', priority: 'high' })),
      taskRow(task({ id: 'c', title: 'C', dueDate: '2026-12-10' })),
      taskRow(task({ id: 'old', status: 'done', doneAt: '2026-12-01T10:00:00Z' })),
      taskRow(task({ id: 'new', status: 'done', doneAt: '2026-12-08T10:00:00Z' })),
      caseRow(memberCase({ status: 'resolved', updatedAt: '2026-12-05T10:00:00Z' }), 'Step 2'),
    ];
    const sections = myWorkSections(rows, '2026-12-09', '2026-12-13');
    expect(sections.map((section) => section.key)).toEqual(['overdue', 'earliest', 'today', 'week', 'later', 'none', 'done']);
    expect(sections.find((section) => section.key === 'week')?.rows.map((row) => row.key)).toEqual(['task:c', 'task:a', 'task:b']);
    expect(sections.find((section) => section.key === 'done')?.rows.map((row) => row.key)).toEqual(['task:new', 'case:case-1', 'task:old']);
  });
});

// Record 15003: on an iPhone es-US puts the month first ("dic 6") and spells
// "p.m."; My work's Spanish uses plain es, as the case and booking screens do.
describe('My work dates and times in Spanish (record 15003)', () => {
  const words = { today: 'Hoy', tomorrow: 'Mañana' };
  it('formats due days with plain es, day first', () => {
    expect(myWorkScreenLocale('es-US')).toBe('es');
    expect(myWorkScreenLocale('en-US')).toBe('en-US');
    const Real = Intl.DateTimeFormat;
    const spy = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat { return new Real(locale, options); });
    try {
      expect(myWorkDueLabel('2026-12-06', '2026-12-20', '2026-12-26', 'es-US', words)).toBe('6 dic');
      expect(spy.mock.calls.at(-1)?.[0]).toBe('es');
      expect(myWorkDueLabel('2025-04-01', '2026-12-20', '2026-12-26', 'es-US', words)).toBe('1 abr 2025');
      expect(myWorkDueLabel('2026-12-06', '2026-12-20', '2026-12-26', 'en-US', words)).toBe('Dec 6');
    } finally {
      spy.mockRestore();
    }
  });
  it('writes a one-on-one time with "p. m." and its zone label', () => {
    expect(myWorkClockLabel('2026-12-22T20:15:00Z', 'es-US', 'America/New_York')).toBe('3:15 p. m. ET');
    expect(myWorkClockLabel('2026-12-22T20:15:00Z', 'en-US', 'America/New_York')).toBe('3:15 PM ET');
    expect(myWorkClockLabel('not a time', 'es-US', 'America/New_York')).toBe('');
  });
});

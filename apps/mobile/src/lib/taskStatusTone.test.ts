import { describe, expect, it } from 'vitest';

import { taskIsOverdue, taskStatusTone } from './taskStatusTone';

// Record #12808: task states are told apart by tone, and a late task says so.
describe('task status tone', () => {
  it('gives each task state its own tone', () => {
    expect(['needs_review', 'in_progress', 'done', 'to_do', 'backlog', 'unknown'].map((status) => taskStatusTone({ status })))
      .toEqual(['due', 'info', 'ok', 'neutral', 'neutral', 'neutral']);
    expect(taskStatusTone({ status: 'in_progress', blocked: true })).toBe('due');
  });

  it('flags an unfinished task past its due date', () => {
    const now = new Date('2026-12-07T21:00:00Z');
    expect(taskIsOverdue({ status: 'to_do', dueDate: '2026-12-05' }, now, 'America/New_York')).toBe(true);
    expect(taskIsOverdue({ status: 'to_do', dueDate: '2026-12-07' }, now, 'America/New_York')).toBe(false);
    expect(taskIsOverdue({ status: 'done', dueDate: '2026-11-28' }, now, 'America/New_York')).toBe(false);
    expect(taskIsOverdue({ status: 'to_do', dueDate: null }, now, 'America/New_York')).toBe(false);
  });

  // Tooling ledger 1492 (standards 2.5): the reader's own day decides, not the
  // Eastern one. At 1:00 AM Eastern on Dec 8 it is still 10:00 PM on Dec 7 in
  // Los Angeles, so a task due Dec 7 is not yet overdue there; in Tokyo it is
  // already Dec 8 afternoon, so one due Dec 7 is overdue.
  it('counts the reader\'s own day, in their time zone', () => {
    const now = new Date('2026-12-08T06:00:00Z');
    const dueDec7 = { status: 'to_do', dueDate: '2026-12-07' };
    expect(taskIsOverdue(dueDec7, now, 'America/Los_Angeles')).toBe(false);
    expect(taskIsOverdue(dueDec7, now, 'America/New_York')).toBe(true);
    expect(taskIsOverdue(dueDec7, new Date('2026-12-07T16:00:00Z'), 'Asia/Tokyo')).toBe(true);
    expect(taskIsOverdue(dueDec7, new Date('2026-12-07T16:00:00Z'), 'America/New_York')).toBe(false);
  });
});

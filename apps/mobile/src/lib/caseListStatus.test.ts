import { describe, expect, it } from 'vitest';

import { caseDeadlinePassed, caseListStatus, openCasesFirst } from './caseListStatus';

// Record #12808: My cases shows each case's status as a pill, flags an open
// case past its deadline as Overdue, and lists open cases before closed ones.
describe('issue list status', () => {
  const now = new Date('2026-12-07T21:00:00Z');

  it('flags an open issue past its Eastern-calendar deadline as overdue', () => {
    expect(caseListStatus({ status: 'active', deadline: '2026-12-06' }, now)).toEqual({ key: 'Overdue', tone: 'danger' });
    expect(caseListStatus({ status: 'active', deadline: '2026-12-07' }, now)).toEqual({ key: 'Active', tone: 'info' });
    expect(caseListStatus({ status: 'active', deadline: null }, now)).toEqual({ key: 'Active', tone: 'info' });
  });

  // #9446: 1:30 AM in New York on Dec 8 is 10:30 PM on Dec 7 in Los Angeles
  // and 7:30 AM on Dec 8 in Berlin; 6:30 PM on Dec 7 in New York is Dec 8 in Berlin.
  it('counts the deadline on the zone the issue is dated in', () => {
    const due = { status: 'active', deadline: '2026-12-07' };
    const early = new Date('2026-12-08T06:30:00Z');
    expect(caseDeadlinePassed({ ...due, timeZone: 'America/Los_Angeles' }, early)).toBe(false);
    expect(caseListStatus({ ...due, timeZone: 'America/Los_Angeles' }, early).key).toBe('Active');
    expect(caseListStatus({ ...due, timeZone: 'America/New_York' }, early).key).toBe('Overdue');
    expect(caseListStatus({ ...due, timeZone: null }, early).key).toBe('Overdue');
    const evening = new Date('2026-12-07T23:30:00Z');
    expect(caseListStatus({ ...due, timeZone: 'Europe/Berlin' }, evening).key).toBe('Overdue');
    expect(caseListStatus(due, evening).key).toBe('Active');
  });

  it('still draws an issue whose stored zone this phone does not know (#9446)', () => {
    const row = { status: 'active', deadline: '2026-12-06', timeZone: 'America/Not_A_Place' };
    expect(caseListStatus(row, new Date('2026-12-07T23:30:00Z')).key).toBe('Overdue');
    expect(caseListStatus(row, new Date('2026-12-05T12:00:00Z')).key).toBe('Active');
  });

  it('never flags a resolved issue', () => {
    expect(caseListStatus({ status: 'resolved', deadline: '2026-10-01' }, now)).toEqual({ key: 'Resolved', tone: 'ok' });
  });

  it('never prints or opens a status the app does not know', () => {
    expect(caseListStatus({ status: 'awaiting_member', deadline: '2026-10-01' }, now)).toEqual({ key: 'Status unavailable', tone: 'neutral' });
    expect(openCasesFirst([{ status: 'awaiting_member' }]).closed).toHaveLength(1);
  });

  it('lists open issues first and keeps each group in order', () => {
    const rows = [{ id: 'a', status: 'resolved' }, { id: 'b', status: 'active' }, { id: 'c', status: 'resolved' }, { id: 'd', status: 'Active' }];
    const { open, closed } = openCasesFirst(rows);
    expect(open.map((row) => row.id)).toEqual(['b', 'd']);
    expect(closed.map((row) => row.id)).toEqual(['a', 'c']);
  });
});

import type { NativeUiKey } from './nativeUiCopy';
import type { StatusTone } from '../theme/statusRamp';
import { calendarDaysUntil } from './whatMattersShared';

// Record #12808 (android-member-118, android-member-254, ios-member-266,
// android-advisor-081, ios-member-109, android-admin-298): a case row on My
// cases carries its status as a pill. An open case whose deadline has passed
// on the case's own calendar (#9446) says Overdue in danger; open cases list before
// closed ones, each group in the order it arrived. A stored status the app
// does not know reads "Status unavailable" and lists with the closed cases,
// the same on My cases, Work and the case page.
export type CaseListRow = { status: string; deadline?: string | null; timeZone?: string | null };

/** An open case whose own deadline day is over where the case's dates are counted. */
export function caseDeadlinePassed(row: CaseListRow, now: Date = new Date()): boolean {
  return caseIsOpen(row) && (calendarDaysUntil(row.deadline, now, row.timeZone) ?? 0) < 0;
}

export function caseIsOpen(row: CaseListRow): boolean {
  return row.status.toLowerCase() === 'active';
}

export type CaseListStatus = { key: NativeUiKey; tone: StatusTone };

/** A stored status the app does not know: never printed as saved (#9529). */
export const UNAVAILABLE_CASE_STATUS: CaseListStatus = { key: 'Status unavailable', tone: 'neutral' };

export function caseListStatus(row: CaseListRow, now: Date = new Date()): CaseListStatus {
  const status = row.status.toLowerCase();
  if (status === 'resolved') return { key: 'Resolved', tone: 'ok' };
  if (status !== 'active') return UNAVAILABLE_CASE_STATUS;
  if (caseDeadlinePassed(row, now)) return { key: 'Overdue', tone: 'danger' };
  return { key: 'Active', tone: 'info' };
}

export function openCasesFirst<T extends CaseListRow>(rows: readonly T[]): { open: T[]; closed: T[] } {
  return { open: rows.filter(caseIsOpen), closed: rows.filter((row) => !caseIsOpen(row)) };
}

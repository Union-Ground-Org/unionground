import type { StatusTone } from '../theme/statusRamp';
import { myWorkToday } from './myWorkList';

// Record #12808 (android-steward-338, android-vp-040, android-coordinator-299,
// ios-steward-443, ios-admin-349) and standards 2.8: a chapter task's status
// pill carries its tone, and a task that is not done and whose due date is
// before the reader's own day shows a second pill that says Overdue in danger.
// The day is the reader's, in their own time zone (standards 2.5; tooling
// ledger 1492), the same day My work and a conversation's task cards use.
// Needs review (someone's action) is due, In progress info, Done ok, To do
// and Backlog neutral; Blocked is due with its own word.
const TASK_TONES: Record<string, StatusTone> = { needs_review: 'due', in_progress: 'info', done: 'ok', to_do: 'neutral', backlog: 'neutral' };

export function taskStatusTone(task: { status: string; blocked?: boolean }): StatusTone {
  if (task.blocked) return 'due';
  return TASK_TONES[task.status] ?? 'neutral';
}

export function taskIsOverdue(task: { status: string; dueDate: string | null }, now: Date, zone: string): boolean {
  if (task.status === 'done' || !task.dueDate) return false;
  return task.dueDate.slice(0, 10) < myWorkToday(now, zone);
}

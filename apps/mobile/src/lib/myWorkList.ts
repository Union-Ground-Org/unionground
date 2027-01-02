// My work as one list, by when it is due, in quiet rows (#13579).
// Area 1 holds the person's
// tasks and cases; area 2 adds forms to finish, reminders, open votes and
// appointments (myWorkKinds.ts builds those rows).
import type { MemberCase } from '../models/member';
import type { MyWorkTask, MyWorkTaskPriority, MyWorkTaskStatus } from '../services/myWorkTasks';
import type { TaskEditFailure } from '../services/taskEditing';
import { addDays, groupTimeZone, zoneDay } from '../../../../src/lib/zoneTime.js';
import { deviceTimeZoneLabel } from './evidenceTimestamp';
import { caseStepInReview } from './caseStepLabels';
import { currentNextDeadline } from './whatMattersShared';
import { caseStageTone } from './featureStatusTones';
import { taskStatusTone } from './taskStatusTone';
import type { StatusTone } from '../theme/statusRamp';
import type { NativeUiKey } from './nativeUiCopy';

export type MyWorkGroupKey = 'overdue' | 'earliest' | 'today' | 'week' | 'later' | 'none' | 'done';
export const MY_WORK_GROUPS: readonly MyWorkGroupKey[] = ['overdue', 'earliest', 'today', 'week', 'later', 'none', 'done'];

/**
 * The kinds that join tasks and cases in area 2. Each row opens its kind's
 * own screen. None of them reaches Done: a submitted form, a cast vote, a
 * finished reminder and a past appointment leave the list, and Done holds
 * settled cases and finished tasks only.
 */
export type MyWorkOtherKind = 'form' | 'reminder' | 'vote' | 'appointment';
export type MyWorkKind = 'task' | 'case' | MyWorkOtherKind;

export type MyWorkRow =
  | { kind: 'task'; key: string; title: string; place: string; due: string | null; priority: MyWorkTaskPriority | null; status: MyWorkTaskStatus; done: boolean; task: MyWorkTask }
  | { kind: 'case'; key: string; title: string; place: string; due: string | null; earliest?: boolean; estimate?: boolean; today?: string; uncounted?: true; priority: null; status: 'in_review' | 'active' | 'settled' | 'unknown'; done: boolean; item: MemberCase }
  | { kind: MyWorkOtherKind; key: string; title: string; place: string; due: string | null; priority: null; status: 'open'; done: false; href: string }
  | { kind: 'reminder'; key: string; title: string; place: string; due: string | null; priority: null; status: 'open'; done: false; personal: true; href: '/work' };

const DAY = /^\d{4}-\d{2}-\d{2}/;

function calendarDay(value: string | null | undefined): string | null {
  const match = DAY.exec(String(value ?? ''));
  return match ? match[0] : null;
}

/**
 * An issue's due day, the one My issues shows (caseDueLine): an open step date
 * before the issue's own.
 */
export function caseDueDay(item: CaseDates, now: Date = new Date()): string | null {
  return caseDue(item, now).due;
}

type CaseDates = Pick<MemberCase, 'deadline' | 'nextDeadline' | 'timeZone'>;

// `zone` is the clock stored with the date.
function caseDue(item: CaseDates, now: Date): { due: string | null; earliest: boolean; estimate?: boolean; uncounted?: true; zone: string | null } {
  const next = currentNextDeadline(item, now);
  const ordinary = calendarDay(next?.kind === 'step' ? next.dueOn : item.deadline);
  return { due: ordinary, earliest: false, zone: next?.timeZone ?? item.timeZone ?? null };
}

export function taskRow(task: MyWorkTask): MyWorkRow {
  return {
    kind: 'task',
    key: `task:${task.id}`,
    title: task.title,
    place: task.workstream,
    due: calendarDay(task.dueDate),
    priority: task.priority,
    status: task.status,
    done: task.status === 'done',
    task,
  };
}

export function caseRow(item: MemberCase, step: string, now: Date = new Date()): MyWorkRow {
  const { zone, ...date } = caseDue(item, now);
  const status = item.status.toLowerCase();
  const active = status === 'active';
  return {
    kind: 'case',
    key: `case:${item.id}`,
    title: item.title,
    place: step,
    ...date,
    // The day it is now on the clock the date is counted on (#9446): a case can
    // be due today, or past, where it belongs while the person's own day differs.
    ...(zone ? { today: myWorkToday(now, groupTimeZone(zone)) } : {}),
    priority: null,
    // Anything but active is settled, as the Work tab's Settled group was; a
    // status the app does not know says so instead of passing as resolved.
    status: active ? (caseStepInReview(item) ? 'in_review' : 'active') : status === 'resolved' ? 'settled' : 'unknown',
    done: !active,
    item,
  };
}

/**
 * The last day of the week holding `today`, for a week that starts on
 * `weekStart` (ISO weekday, 1 Monday to 7 Sunday; the organization's
 * regional format, Monday when it has none, as the web task calendar).
 */
export function weekEndDay(today: string, weekStart = 1): string {
  const [year, month, day] = today.split('-').map(Number) as [number, number, number];
  const isoWeekday = ((new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7) + 1; // utc-day: a civil date's weekday
  const start = ((weekStart - 1) % 7 + 7) % 7 + 1;
  const daysIntoWeek = (isoWeekday - start + 7) % 7;
  return addDays(today, 6 - daysIntoWeek) ?? today;
}

/** The person's calendar day now, in their own zone. */
export function myWorkToday(now: Date, zone: string): string {
  return zoneDay(now, zone) ?? now.toISOString().slice(0, 10); // utc-day: only if the zone cannot be read
}

/**
 * Whether the row's date is only the earliest day a filing can be due (#16584).
 * Once past it has its own group: there may still be time.
 */
export function myWorkEarliest(row: MyWorkRow): boolean {
  return row.kind === 'case' && row.earliest === true;
}

/** A date shown without a count: no clock is known for it (#9446). */
export function myWorkUncounted(row: MyWorkRow): boolean {
  return row.kind === 'case' && row.uncounted === true;
}

/** Today for this row: a case's on its own clock, anything else's the person's. */
export function myWorkRowToday(row: MyWorkRow, today: string): string {
  return row.kind === 'case' ? row.today ?? today : today;
}

export function myWorkGroup(row: MyWorkRow, today: string, weekEnd: string): MyWorkGroupKey {
  if (row.done) return 'done';
  if (!row.due) return 'none';
  const rowToday = myWorkRowToday(row, today);
  if (row.due < rowToday) return myWorkEarliest(row) ? 'earliest' : 'overdue';
  if (row.due === rowToday) return myWorkUncounted(row) ? 'week' : 'today';
  if (row.due <= weekEnd) return 'week';
  return 'later';
}

const PRIORITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };

// Code-unit order, not localeCompare: Hermes builds a collator per call on
// Android (#13586). Days are ISO dates and keys are ids, which sort this way;
// the title is only the last tie-break.
function byCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

// When a finished row finished; only tasks and cases reach Done.
function finishedAt(row: MyWorkRow): number {
  if (row.kind === 'task') return Date.parse(row.task.doneAt ?? row.task.updatedAt);
  if (row.kind === 'case') return Date.parse(row.item.updatedAt);
  return 0;
}

/** The one list's order inside a group; the board orders a column the same way. */
export function compareMyWorkRows(left: MyWorkRow, right: MyWorkRow, group: MyWorkGroupKey): number {
  if (group === 'done') return finishedAt(right) - finishedAt(left) || byCodeUnits(left.key, right.key);
  return byCodeUnits(left.due ?? '', right.due ?? '')
    || (PRIORITY_ORDER[left.priority ?? ''] ?? 3) - (PRIORITY_ORDER[right.priority ?? ''] ?? 3)
    || byCodeUnits(left.title, right.title)
    || byCodeUnits(left.key, right.key);
}

export type MyWorkSection = { key: MyWorkGroupKey; rows: MyWorkRow[] };

/** Every group in order, empty ones included; the screen shows those with rows. */
export function myWorkSections(rows: readonly MyWorkRow[], today: string, weekEnd: string): MyWorkSection[] {
  return MY_WORK_GROUPS.map((key) => ({
    key,
    rows: rows.filter((row) => myWorkGroup(row, today, weekEnd) === key).sort((left, right) => compareMyWorkRows(left, right, key)),
  }));
}

export const MY_WORK_KIND_WORDS = {
  task: 'Task', case: 'Issue', form: 'Form', reminder: 'Reminder', vote: 'Vote', appointment: 'One-on-one',
} satisfies Record<MyWorkKind, NativeUiKey>;

// The reads that can fail, and the kind each names, in the list's own words.
export type MyWorkReadKey = 'tasks' | 'forms' | 'reminders' | 'personalReminders' | 'ballots' | 'appointments';
export const MY_WORK_FAILED_KIND_WORDS = {
  tasks: 'Tasks', forms: 'Forms', reminders: 'Reminders', personalReminders: 'Personal reminders', ballots: 'Votes', appointments: 'One-on-ones',
} satisfies Record<MyWorkReadKey, NativeUiKey>;

/** Where a row opens: the task's field rows (#13580), a case, or its kind's own screen. */
export function myWorkHref(row: MyWorkRow): string {
  return row.kind === 'task' ? `/task/${row.task.id}` : row.kind === 'case' ? `/issue/${row.item.id}` : row.href;
}

/**
 * The due day as the row says it: Today, Tomorrow, a weekday inside the week,
 * otherwise the month and day (with the year when it is not this year). A date
 * without a count is always the month and day.
 */
export function myWorkDueLabel(due: string, today: string, weekEnd: string, locale: string, words: { today: string; tomorrow: string }, uncounted = false): string {
  if (due === today && !uncounted) return words.today;
  locale = myWorkScreenLocale(locale);
  if (due === addDays(today, 1) && !uncounted) return words.tomorrow;
  const [year, month, day] = due.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  if (due > today && due <= weekEnd && !uncounted) return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(date);
  const sameYear = due.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC' }).format(date);
}

// Record 15003: Spanish reads day first and "p. m.", as the case and booking
// screens do (#14910). On an iPhone es-US puts the month first ("dic 6") and
// spells "p.m.", so Spanish uses plain es.
export function myWorkScreenLocale(locale: string): string {
  return locale.startsWith('es') ? 'es' : locale;
}

// An appointment row's time with its zone label ("3:15 p. m. ET"), the label
// Appointments writes. Plain es names zones "GMT-5", so the label comes from
// the zone itself.
export function myWorkClockLabel(value: string, locale: string, timeZone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const time = new Intl.DateTimeFormat(myWorkScreenLocale(locale), { hour: 'numeric', minute: '2-digit', hourCycle: 'h12', timeZone }).format(date).replace(/[\u00A0\u202F]/g, ' '); // zone-labelled: deviceTimeZoneLabel appended below
  const zone = deviceTimeZoneLabel(date, timeZone);
  return zone ? `${time} ${zone}` : time;
}

/** The status word a row shows; none for To do (and none for an open case). */
export type MyWorkStatusWord = 'In review' | 'Status unavailable' | 'Backlog' | 'In progress' | 'Needs review';

export function myWorkStatusWord(row: MyWorkRow): MyWorkStatusWord | null {
  if (row.kind === 'case') return row.status === 'in_review' ? 'In review' : row.status === 'unknown' ? 'Status unavailable' : null;
  if (row.kind !== 'task') return null;
  switch (row.status) {
    case 'backlog': return 'Backlog';
    case 'in_progress': return 'In progress';
    case 'needs_review': return 'Needs review';
    default: return null;
  }
}

/**
 * Tooling ledger 1514 and standards 2.8: the status word a row shows is a word
 * on its own tone, from the same tables the task and case screens use, not one
 * colour for every state. Needs review is amber, In progress and a live case
 * stage blue, Backlog and an unavailable status grey.
 */
export function myWorkStatusTone(row: MyWorkRow): StatusTone | null {
  if (!myWorkStatusWord(row)) return null;
  if (row.kind === 'task') return taskStatusTone({ status: row.status });
  if (row.kind === 'case') return row.status === 'unknown' ? 'neutral' : caseStageTone({ status: row.item.status, step: row.item.step });
  return null;
}

// Roles the server's task status write accepts (update_chapter_task_fields):
// only these may complete a task in the list or move it on the board (W1).
const TASK_STATUS_ROLES: ReadonlySet<string> = new Set(['steward', 'coordinator', 'advisor', 'admin', 'vp']);

export function canChangeTaskStatus(roles: readonly string[] | null | undefined): boolean {
  return (roles ?? []).some((role) => TASK_STATUS_ROLES.has(role));
}

/** Why a status change failed, in words, for the list and the board alike. */
export const MY_WORK_TASK_FAILURE_WORDS = {
  changed: 'This task changed since the list loaded. The list has been reloaded; try again.',
  not_allowed: 'Only campaign staff can change this task.',
  unavailable: 'This task is no longer available.',
  failed: 'The task was not changed. Check your connection and try again.',
  // A status change never moves the dates; the editor's reason reads as failed.
  dates: 'The task was not changed. Check your connection and try again.',
} satisfies Record<TaskEditFailure, NativeUiKey>;

/** A status change whose answer was lost may be stored (#17272): never say that the task was not changed. */
export const MY_WORK_TASK_UNCONFIRMED_WORDS = 'The change could not be confirmed. Check the task here before you try again.' satisfies NativeUiKey;

/**
 * Initials for a chapter task's assignee (#13579 area 3, the Chapter view):
 * the first letter of the first two words, or null when nobody is named.
 */
export function myWorkInitials(name: string | null | undefined): string | null {
  const words = String(name ?? '').trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return null;
  return words.slice(0, 2).map((word) => Array.from(word)[0]?.toUpperCase() ?? '').join('');
}

/** Who a row's task is assigned to, in the Chapter view only; undefined elsewhere. */
export function myWorkAssignee(row: MyWorkRow): string | null | undefined {
  return row.kind === 'task' ? row.task.assignee : undefined;
}

/**
 * A task saved from My work, with the assignee field exactly as the row's own
 * read had it (ledger 1700): a save returns the whole row, assignee included,
 * but only the Chapter read names one, so a task completed under Mine never
 * gains initials.
 */
export function keepReadAssignee(saved: MyWorkTask, shown: MyWorkTask): MyWorkTask {
  const rest: MyWorkTask = { ...saved };
  delete rest.assignee;
  return 'assignee' in shown ? { ...rest, assignee: shown.assignee } : rest;
}

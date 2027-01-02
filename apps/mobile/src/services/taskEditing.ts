import { isDemoPractice } from '../lib/demoPracticeAnswer';
import { writeWasNotAnswered } from '../lib/unansweredWrite';
import type { MobileSessionWriter } from './supabase';
// The phone's task form for a follow-up task (BUG-UNIONGROUND-NATIVE-IOS-EVENT-
// FOLLOW-UP-TASK-OPENS-NOTHING-20261117, #9080): read one task through the
// chapter_tasks read policy, list the people it may be given to, and save its
// title, assignee and due date. Every write goes through the same journalled,
// server-checked RPC the web task editor uses (update_chapter_task_fields), with
// the task's last-seen updated_at so a save never overwrites a newer change.

import { getSupabaseClient } from './supabase';

export const TASK_TITLE_MAX = 160;

export type EditableTask = {
  id: string;
  title: string;
  assigneeId: string | null;
  assigneeName: string;
  startDate: string | null;
  dueDate: string | null;
  updatedAt: string;
};

export type TaskAssignee = { id: string; label: string };

export type TaskEdits = { title: string; assigneeId: string | null; dueDate: string | null };

// Why a read or save did not go through, so the form can say which.
export type TaskEditFailure = 'changed' | 'not_allowed' | 'dates' | 'unavailable' | 'failed';

export class TaskEditError extends Error {
  readonly reason: TaskEditFailure;
  /** The save was sent and no answer came back that says what became of it, so it may be stored (#17272). */
  readonly unconfirmed: boolean;
  constructor(reason: TaskEditFailure, unconfirmed = false) {
    super(`Task edit ${reason}`);
    this.reason = reason;
    this.unconfirmed = unconfirmed;
  }
}

/** Whether a task's save may be stored although it failed here: never a refusal, and never a save that was not sent. */
export function taskSaveUnconfirmed(error: unknown): boolean {
  return error instanceof TaskEditError && error.unconfirmed;
}

const COLUMNS = 'id,title,assignee_id,assignee_name,start_date,due_date,updated_at';

function client() {
  const supabase = getSupabaseClient();
  if (!supabase) throw new TaskEditError('failed');
  return supabase;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function taskFromRow(row: Record<string, unknown> | null | undefined): EditableTask | null {
  if (!row || typeof row.id !== 'string' || typeof row.updated_at !== 'string') return null;
  return {
    id: row.id,
    title: typeof row.title === 'string' ? row.title : '',
    assigneeId: text(row.assignee_id),
    assigneeName: typeof row.assignee_name === 'string' ? row.assignee_name : '',
    startDate: text(row.start_date),
    dueDate: text(row.due_date),
    updatedAt: row.updated_at,
  };
}

/** The failure a PostgREST error stands for (codes from update_chapter_task_fields). */
export function taskEditFailure(error: unknown): TaskEditFailure {
  if (error instanceof TaskEditError) return error.reason;
  if (isDemoPractice(error)) return 'failed';
  const code = String((error as { code?: unknown } | null)?.code ?? '');
  // PT409 since 20261106220000; 40001 before it.
  if (code === 'PT409' || code === '40001') return 'changed';
  if (code === '42501') return 'not_allowed';
  // chapter_tasks_dates_ordered: a due date before the task's start date.
  if (code === '23514') return 'dates';
  // 'task unavailable' (deleted, or outside the person's chapter).
  if (code === '22023') return 'unavailable';
  return 'failed';
}

/** A calendar date written YYYY-MM-DD that exists (no 2026-02-30). */
export function isTaskDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function isTaskTitle(value: string): boolean {
  const title = value.trim();
  return title.length >= 1 && title.length <= TASK_TITLE_MAX;
}

export async function loadEditableTask(taskId: string): Promise<EditableTask> {
  const { data, error } = await client().from('chapter_tasks').select(COLUMNS)
    .eq('id', taskId).is('deleted_at', null).maybeSingle();
  if (error) throw new TaskEditError(taskEditFailure(error));
  const task = taskFromRow(data as Record<string, unknown> | null);
  if (!task) throw new TaskEditError('unavailable');
  return task;
}

/** Everyone in the person's chapter the task may be given to, by name. */
export async function loadTaskAssignees(writer?: MobileSessionWriter): Promise<TaskAssignee[]> {
  const supabase = writer ? await writer.client() : client();
  const { data, error } = await supabase.rpc('list_chapter_task_assignees');
  if (error) throw new TaskEditError(taskEditFailure(error));
  if (!Array.isArray(data)) return [];
  return (data as Record<string, unknown>[]).flatMap((row) => (
    typeof row.user_id === 'string' && typeof row.full_name === 'string' && row.full_name.trim()
      ? [{ id: row.user_id, label: row.full_name.trim() }]
      : []
  ));
}

/**
 * Set a task's status (done to complete it; its earlier status to undo) with
 * the task's last-seen updated_at, through the same writer and RPC as
 * saveTaskEdits. Returns the saved row for the caller to read (#13579).
 */
export async function saveTaskStatus(writer: MobileSessionWriter, task: { id: string; updatedAt: string }, status: string): Promise<Record<string, unknown>> {
  const supabase = await writer.client();
  const response: { data: unknown; error: unknown } = await supabase.rpc('update_chapter_task_fields', {
    p_task_id: task.id,
    p_fields: { status },
    p_expected_updated_at: task.updatedAt,
  });
  if (response.error) throw new TaskEditError(taskEditFailure(response.error), writeWasNotAnswered(response.error));
  // Accepted, but the answer does not show the saved task: that is no refusal.
  const first: unknown = Array.isArray(response.data) ? (response.data as unknown[])[0] : response.data;
  if (!first || typeof first !== 'object') throw new TaskEditError('failed', true);
  const row = first as Record<string, unknown>;
  if (typeof row.id !== 'string') throw new TaskEditError('failed', true);
  return row;
}

export async function saveTaskEdits(writer: MobileSessionWriter, task: EditableTask, edits: TaskEdits): Promise<EditableTask> {
  const title = edits.title.trim();
  if (!isTaskTitle(title) || (edits.dueDate !== null && !isTaskDate(edits.dueDate))) throw new TaskEditError('failed');
  const { data, error } = await (await writer.client()).rpc('update_chapter_task_fields', {
    p_task_id: task.id,
    p_fields: { title, assignee_id: edits.assigneeId, due_date: edits.dueDate },
    p_expected_updated_at: task.updatedAt,
  });
  if (error) throw new TaskEditError(taskEditFailure(error));
  const row = Array.isArray(data) ? data[0] : data;
  const saved = taskFromRow(row as Record<string, unknown> | null);
  if (!saved) throw new TaskEditError('failed');
  return saved;
}

// Keep only the practice signal needed to avoid speaking over the demo alert.
export class TaskRowSaveError extends TaskEditError {
  readonly practice: boolean;
  constructor(error: unknown) {
    super(taskEditFailure(error), writeWasNotAnswered(error));
    this.practice = isDemoPractice(error);
  }
}

export type TaskRowFieldSave = { updatedAt: string | null };

/**
 * #13178 / #14464: one field of a task changed from its row or task screen,
 * through the same RPCs as the web task view (so it is audited the same way).
 * Status, priority and due date send p_expected_updated_at so a stale concurrent
 * write refuses with PT409 instead of overwriting a newer change, and return the
 * saved row's updated_at so immediate Undo and later edits use the fresh version.
 * The assignee goes through set_chapter_task_assignees, which replaces the list
 * and has no p_expected_updated_at parameter yet; the row offers it only while
 * the task has at most one assignee.
 */
export async function saveTaskRowField(
  writer: MobileSessionWriter,
  taskId: string,
  field: 'status' | 'priority' | 'assignee' | 'due',
  value: string | null,
  expectedUpdatedAt: string,
): Promise<TaskRowFieldSave> {
  if (field === 'due' && value !== null && !isTaskDate(value)) throw new TaskEditError('failed');
  if (field !== 'assignee' && !expectedUpdatedAt.trim()) throw new TaskEditError('failed');
  const supabase = await writer.client();
  if (field === 'assignee') {
    const { error }: { error: unknown } = await supabase.rpc('set_chapter_task_assignees', {
      p_task_id: taskId,
      p_assignee_ids: value ? [value] : [],
    });
    if (error) throw new TaskRowSaveError(error);
    return { updatedAt: null };
  }
  const { data, error }: { data: unknown; error: unknown } = await supabase.rpc('update_chapter_task_fields', {
    p_task_id: taskId,
    p_fields: field === 'due' ? { due_date: value } : { [field]: value },
    p_expected_updated_at: expectedUpdatedAt,
  });
  if (error) throw new TaskRowSaveError(error);
  const row = Array.isArray(data) ? (data as unknown[])[0] : data;
  const updatedAt = row && typeof row === 'object' ? text((row as Record<string, unknown>).updated_at) : null;
  return { updatedAt };
}

/** Who a task is assigned to now, in order, read when its assignee sheet opens. */
export async function loadTaskAssigneeIDs(writer: MobileSessionWriter, taskId: string): Promise<string[]> {
  const { data, error } = await (await writer.client()).from('chapter_task_assignments').select('assignee_id,position')
    .eq('task_id', taskId).order('position').limit(12);
  if (error) throw new TaskEditError(taskEditFailure(error));
  return Array.isArray(data) ? (data as Record<string, unknown>[]).flatMap((row) => typeof row.assignee_id === 'string' ? [row.assignee_id] : []) : [];
}

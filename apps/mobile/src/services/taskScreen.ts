import { TASK_MESSAGE_MAX, taskMessageBlock } from '../../../../src/lib/shared-core/taskMessageLimit.js';
import { parseChecklist, toggleChecklistItem } from '../../../../src/lib/kanban.js';
import { isDemoPractice } from '../lib/demoPracticeAnswer';
import { withReadDeadline } from '../lib/readDeadline';
import { taskEditFailure, TaskEditError } from './taskEditing';
import type { MobileSessionWriter } from './supabase';

// REQ-UNIONGROUND-PHONE-TASK-SCREEN-FIELDS-AS-ROWS-20261209 (#13580): what the
// phone's task screen reads and writes. Every read is one the website's task
// view already makes (src/views/TaskModal.jsx, src/lib/memberApi.js): the task
// row, its activity and its comments, which any member of the task's chapter
// may read, and the chapter's people for the names. The writes are the
// server's staff-only RPCs, so a refusal comes back as it does on the website.

export const TASK_ACTIVITY_LIMIT = 50;
export const TASK_COMMENT_LIMIT = 200;
export const TASK_COMMENT_MAX = TASK_MESSAGE_MAX;
// The names are best effort, so their read gets a shorter bound of its own: a
// slow people list shows the task with unnamed authors instead of holding it.
// The screen bounds the whole read with withReadDeadline (20 seconds).
export const TASK_PEOPLE_DEADLINE_MS = 8_000;

export type TaskScreenTask = {
  id: string;
  number: number | null;
  title: string;
  description: string;
  status: string;
  priority: string;
  workstream: string;
  type: string | null;
  assignee: string;
  dueDate: string | null;
  updatedAt: string;
};
export type TaskActivityEntry = { id: string; actorId: string | null; action: string; at: string };
export type TaskComment = { id: string; authorId: string | null; body: string; at: string };
export type TaskScreenData = {
  task: TaskScreenTask;
  activity: TaskActivityEntry[];
  comments: TaskComment[];
  /** More comments exist than the newest TASK_COMMENT_LIMIT shown. */
  olderComments: boolean;
  /** Chapter people by id, for the names in activity and comments; empty when the list could not be read. */
  names: Map<string, string>;
};

const TASK_COLUMNS = 'id,task_number,title,description,status,priority,workstream,task_type,assignee_name,due_date,updated_at';

const text = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);
const optionalText = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

export function taskFromRow(row: Record<string, unknown>): TaskScreenTask {
  return {
    id: text(row.id),
    number: typeof row.task_number === 'number' ? row.task_number : null,
    title: text(row.title),
    description: text(row.description),
    status: text(row.status, 'to_do'),
    priority: text(row.priority, 'medium'),
    workstream: text(row.workstream),
    type: optionalText(row.task_type),
    assignee: text(row.assignee_name, 'Unassigned') || 'Unassigned',
    dueDate: optionalText(row.due_date),
    updatedAt: text(row.updated_at),
  };
}

/**
 * The task, its newest activity first and its comments oldest first. The
 * comments are the newest TASK_COMMENT_LIMIT (one more is read to know
 * whether older ones exist), so a long task never hides its latest. A task
 * that is archived, gone or outside the reader's chapter reads as `null`.
 * The names are best effort: activity and comments still show without them.
 */
export async function loadTaskScreen(writer: MobileSessionWriter, taskId: string): Promise<TaskScreenData | null> {
  const client = await writer.client();
  const people: Promise<{ data: unknown; error: unknown }> = Promise.resolve(client.rpc('list_chapter_task_assignees'));
  const [taskRead, activityRead, commentRead, peopleRead] = await Promise.all([
    client.from('chapter_tasks').select(TASK_COLUMNS).eq('id', taskId).is('deleted_at', null).maybeSingle(),
    client.from('chapter_task_activity').select('id,actor_id,action,created_at').eq('task_id', taskId)
      .order('created_at', { ascending: false }).limit(TASK_ACTIVITY_LIMIT),
    client.from('chapter_task_comments').select('id,author_id,body,created_at').eq('task_id', taskId)
      .order('created_at', { ascending: false }).limit(TASK_COMMENT_LIMIT + 1),
    withReadDeadline(people, TASK_PEOPLE_DEADLINE_MS).then((result) => result, () => ({ data: null, error: true })),
  ]);
  if (taskRead.error) throw new TaskEditError(taskEditFailure(taskRead.error));
  if (!taskRead.data) return null;
  if (activityRead.error) throw new TaskEditError(taskEditFailure(activityRead.error));
  if (commentRead.error) throw new TaskEditError(taskEditFailure(commentRead.error));
  const rows = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value as Record<string, unknown>[] : []);
  const commentRows = rows(commentRead.data);
  const names = new Map<string, string>();
  if (!peopleRead.error) {
    for (const person of rows(peopleRead.data)) {
      if (typeof person.user_id === 'string' && typeof person.full_name === 'string' && person.full_name) names.set(person.user_id, person.full_name);
    }
  }
  return {
    task: taskFromRow(taskRead.data as Record<string, unknown>),
    activity: rows(activityRead.data).map((row) => ({ id: text(row.id), actorId: optionalText(row.actor_id), action: text(row.action), at: text(row.created_at) })),
    comments: commentRows.slice(0, TASK_COMMENT_LIMIT).reverse()
      .map((row) => ({ id: text(row.id), authorId: optionalText(row.author_id), body: text(row.body), at: text(row.created_at) })),
    olderComments: commentRows.length > TASK_COMMENT_LIMIT,
    names,
  };
}

/** The task's checklist, read from its description as the website reads it (src/lib/kanban.js). */
export function taskChecklist(description: string): { items: { index: number; checked: boolean; text: string }[]; done: number; total: number } {
  return parseChecklist(description);
}

/**
 * Ticks or clears one checklist line. The description is written whole with
 * the task's last-read version, so a task changed elsewhere is refused
 * (`changed`) and nothing is overwritten.
 */
export async function toggleTaskChecklistItem(writer: MobileSessionWriter, task: TaskScreenTask, lineIndex: number): Promise<TaskScreenTask> {
  const description = toggleChecklistItem(task.description, lineIndex);
  const { data, error }: { data: unknown; error: unknown } = await (await writer.client()).rpc('update_chapter_task_content', {
    p_task_id: task.id,
    p_expected_updated_at: task.updatedAt,
    p_description: description,
  });
  if (error) throw new TaskEditError(taskEditFailure(error));
  const row = Array.isArray(data) ? data[0] : data;
  return row && typeof row === 'object' ? taskFromRow(row as Record<string, unknown>) : { ...task, description };
}

/** Adds a comment to the task; the server notifies the creator, the assignee and anyone mentioned. */
export async function addTaskComment(writer: MobileSessionWriter, taskId: string, body: string): Promise<void> {
  const clean = body.trim();
  if (taskMessageBlock(clean)) throw new TaskEditError('failed');
  const { error }: { error: unknown } = await (await writer.client()).rpc('add_chapter_task_comment', { p_task_id: taskId, p_body: clean, p_mention_ids: [] });
  // Practice keeps its mark, so the composer knows nothing was posted (#16388).
  if (isDemoPractice(error)) throw error;
  if (error) throw new TaskEditError(taskEditFailure(error));
}

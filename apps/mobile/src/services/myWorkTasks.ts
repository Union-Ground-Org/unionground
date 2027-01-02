// The person's own tasks for the Work tab's one list (#13579 area 1). Read
// through the chapter_tasks and chapter_task_assignments read policies, as
// Home's "Assigned to you" reads them (memberHomeAttention.ts); no new server
// read. Completing and its Undo go through update_chapter_task_fields with the
// task's last-seen updated_at, through the task editor's own write
// (taskEditing.ts saveTaskStatus) and the writer the screen captured. The
// server refuses that write to anyone without a staff role, so the list offers
// the check circle only where it will be accepted (W1).
import { positiveTaskNumber } from '../lib/taskDiscussions';
import type { MobileSessionWriter } from './supabase';
import { getSupabaseClient } from './supabase';
import { TaskEditError, saveTaskStatus } from './taskEditing';

export const MY_WORK_TASK_WINDOW = 200;
// Finished tasks shown under Done: the last 30 days (OPTIONS-13579 item 3, A).
export const MY_WORK_DONE_DAYS = 30;

export type MyWorkTaskStatus = 'backlog' | 'to_do' | 'in_progress' | 'needs_review' | 'done';
export type MyWorkTaskPriority = 'low' | 'medium' | 'high';

export type MyWorkTask = {
  id: string;
  title: string;
  status: MyWorkTaskStatus;
  priority: MyWorkTaskPriority | null;
  workstream: string;
  dueDate: string | null;
  doneAt: string | null;
  updatedAt: string;
  taskNumber?: number;
  // The chapter's view only: who the task is assigned to, for the row's initials.
  assignee?: string | null;
  // The chapter's view only: the task's own chapter, for its reference (ledger 1700).
  chapterID?: string;
};

const STATUSES = new Set<string>(['backlog', 'to_do', 'in_progress', 'needs_review', 'done']);
const PRIORITIES = new Set<string>(['low', 'medium', 'high']);
export const MY_WORK_TASK_COLUMNS = 'id,title,status,priority,workstream,due_date,done_at,updated_at,task_number';
const UUID = /^[0-9a-f-]{36}$/i;

function client() {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('The secure mobile backend is not configured.');
  return supabase;
}

function list<T>(data: unknown): T[] {
  return Array.isArray(data) ? data as T[] : [];
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

export function myWorkTaskFromRow(row: Record<string, unknown>): MyWorkTask | null {
  if (typeof row.id !== 'string' || typeof row.updated_at !== 'string') return null;
  const status = typeof row.status === 'string' && STATUSES.has(row.status) ? row.status as MyWorkTaskStatus : null;
  if (!status) return null;
  const taskNumber = positiveTaskNumber(row.task_number);
  return {
    id: row.id,
    title: typeof row.title === 'string' ? row.title : '',
    status,
    priority: typeof row.priority === 'string' && PRIORITIES.has(row.priority) ? row.priority as MyWorkTaskPriority : null,
    workstream: typeof row.workstream === 'string' ? row.workstream.trim() : '',
    dueDate: text(row.due_date),
    doneAt: text(row.done_at),
    updatedAt: row.updated_at,
    ...(taskNumber === null ? {} : { taskNumber }),
    ...('assignee_name' in row ? { assignee: text(row.assignee_name) } : {}),
    ...(typeof row.chapter_id === 'string' && row.chapter_id ? { chapterID: row.chapter_id } : {}),
  };
}

/**
 * The person's tasks in their chapter: open ones, and those finished in the
 * last MY_WORK_DONE_DAYS days. A task is theirs as primary assignee or as a
 * co-assignee. A failed read throws, so the list never shows it as empty.
 */
export async function loadMyWorkTasks(userID: string, chapterID: string | null, now: Date = new Date()): Promise<MyWorkTask[]> {
  if (!chapterID) return [];
  const supabase = client();
  const since = new Date(now.getTime() - MY_WORK_DONE_DAYS * 86_400_000).toISOString();
  const assignments = await supabase.from('chapter_task_assignments')
    .select('task_id')
    .eq('assignee_id', userID)
    .eq('chapter_id', chapterID)
    .order('assigned_at', { ascending: false })
    .order('task_id')
    .limit(MY_WORK_TASK_WINDOW);
  if (assignments.error) throw assignments.error;
  const assigned = list<{ task_id: unknown }>(assignments.data).flatMap((row) => (
    typeof row.task_id === 'string' && UUID.test(row.task_id) ? [row.task_id] : []
  ));
  const owners = [`assignee_id.eq.${userID}`, ...(assigned.length ? [`id.in.(${assigned.join(',')})`] : [])].join(',');
  const [open, done] = await Promise.all([
    supabase.from('chapter_tasks').select(MY_WORK_TASK_COLUMNS)
      .eq('chapter_id', chapterID).neq('status', 'done').or(owners)
      .order('due_date', { ascending: true, nullsFirst: false })
      .limit(MY_WORK_TASK_WINDOW),
    supabase.from('chapter_tasks').select(MY_WORK_TASK_COLUMNS)
      .eq('chapter_id', chapterID).eq('status', 'done').gte('done_at', since).or(owners)
      .order('done_at', { ascending: false })
      .limit(MY_WORK_TASK_WINDOW),
  ]);
  if (open.error) throw open.error;
  if (done.error) throw done.error;
  const seen = new Set<string>();
  return [...list<Record<string, unknown>>(open.data), ...list<Record<string, unknown>>(done.data)].flatMap((row) => {
    const task = myWorkTaskFromRow(row);
    if (!task || seen.has(task.id)) return [];
    seen.add(task.id);
    return [task];
  });
}

/**
 * The chapter's tasks for My work's Chapter view (#13579 area 3): open ones,
 * and those finished in the last MY_WORK_DONE_DAYS days, through the same
 * chapter_tasks read policy the Chapter tasks screen reads them by. Each
 * carries its assignee's name for the row's initials. A failed read throws,
 * so the list never shows it as empty. Open tasks are read page by page to
 * the end, as the retired screen read them (ledger 1700): none is cut off.
 * Like that screen, it reads every chapter_tasks row the policy lets the
 * person read, not only their dashboard chapter's (an organization President
 * sees the chapters they cover), and each task keeps its own chapter id.
 */
export async function loadChapterWorkTasks(now: Date = new Date()): Promise<MyWorkTask[]> {
  const supabase = client();
  const since = new Date(now.getTime() - MY_WORK_DONE_DAYS * 86_400_000).toISOString();
  const columns = `${MY_WORK_TASK_COLUMNS},assignee_name,chapter_id`;
  const readOpen = async (): Promise<Record<string, unknown>[]> => {
    const rows: Record<string, unknown>[] = [];
    for (let from = 0; ; from += MY_WORK_TASK_WINDOW) {
      const page = await supabase.from('chapter_tasks').select(columns)
        .neq('status', 'done').is('deleted_at', null)
        .order('due_date', { ascending: true, nullsFirst: false })
        .order('id', { ascending: true })
        .range(from, from + MY_WORK_TASK_WINDOW - 1);
      if (page.error) throw page.error;
      const data = list<Record<string, unknown>>(page.data);
      rows.push(...data);
      if (data.length < MY_WORK_TASK_WINDOW) return rows;
    }
  };
  const [open, done] = await Promise.all([
    readOpen(),
    supabase.from('chapter_tasks').select(columns)
      .eq('status', 'done').is('deleted_at', null).gte('done_at', since)
      .order('done_at', { ascending: false })
      .limit(MY_WORK_TASK_WINDOW),
  ]);
  if (done.error) throw done.error;
  return [...open, ...list<Record<string, unknown>>(done.data)].flatMap((row) => {
    const task = myWorkTaskFromRow(row);
    return task ? [task] : [];
  });
}

/**
 * Set a task's status through the task editor's write (taskEditing.ts
 * saveTaskStatus, the writer the screen captured), and read the saved task.
 * A refusal throws TaskEditError with its reason (taskEditFailure).
 */
export async function setMyWorkTaskStatus(writer: MobileSessionWriter, task: Pick<MyWorkTask, 'id' | 'updatedAt'>, status: MyWorkTaskStatus): Promise<MyWorkTask> {
  const saved = myWorkTaskFromRow(await saveTaskStatus(writer, task, status));
  if (!saved) throw new TaskEditError('failed', true);
  return saved;
}

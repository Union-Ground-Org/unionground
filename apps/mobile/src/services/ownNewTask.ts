import { MY_WORK_TASK_COLUMNS, myWorkTaskFromRow, type MyWorkTask } from './myWorkTasks';
import type { MobileSessionWriter } from './supabase';
import type { QuickAddFields } from './taskQuickAdd';

/** What a new task was sent with. */
export type SentTask = Pick<QuickAddFields, 'title' | 'status' | 'dueDate' | 'workstream'>;

/** When the person's newest task was made, on the server's clock; null when they have made none (#16114). */
export async function newestOwnTaskTime(writer: MobileSessionWriter): Promise<string | null> {
  if (!writer.userId) throw new Error('No signed-in person to read tasks for.');
  const { data, error } = await (await writer.client()).from('chapter_tasks').select('created_at')
    .eq('created_by', writer.userId).order('created_at', { ascending: false }).limit(1);
  if (error) throw error;
  const newest = (Array.isArray(data) ? data as { created_at?: unknown }[] : [])[0]?.created_at;
  return typeof newest === 'string' ? newest : null;
}

/**
 * Record 16114: after a lost answer, the task the person just made: their own,
 * with the title as sent, newer than `since` (their newest task before the
 * first send). One that stands as it was sent is it. One that was changed since
 * it was made is it too: somebody may have moved it meanwhile, and sending it
 * again would make a second one. One that was made otherwise and never changed
 * is another task.
 */
export async function findOwnNewTask(writer: MobileSessionWriter, sent: SentTask, since: string | null): Promise<MyWorkTask | null> {
  if (!writer.userId) throw new Error('No signed-in person to read tasks for.');
  const made = (await writer.client()).from('chapter_tasks').select(`${MY_WORK_TASK_COLUMNS},created_at`)
    .eq('created_by', writer.userId).eq('title', sent.title.trim()).is('deleted_at', null);
  const { data, error } = await (since ? made.gt('created_at', since) : made).order('created_at', { ascending: false }).limit(20);
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('The tasks could not be read.');
  const rows = data as unknown[] as Record<string, unknown>[];
  const row = rows.find((item) => item.status === sent.status && item.workstream === sent.workstream && (item.due_date ?? null) === sent.dueDate)
    ?? rows.find((item) => item.updated_at !== item.created_at);
  return row ? myWorkTaskFromRow(row) : null;
}

// #13581: title-only chapter creation and atomic message-linked creation.
// The server owns staff, chapter, assignee and workstream checks. Only the
// message path is idempotent under its canonical once-per-source key.
import type { MobileSessionWriter } from './supabase';
import { isTaskDate, isTaskTitle, TaskEditError } from './taskEditing';
import { MY_WORK_TASK_COLUMNS as TASK_COLUMNS, myWorkTaskFromRow, type MyWorkTask, type MyWorkTaskStatus } from './myWorkTasks';

export type MessageTaskSource = { kind: 'private_message' | 'channel_post'; id: string; chapterId: string; organizationId: string };

export type QuickAddFields = {
  title: string;
  status: MyWorkTaskStatus;
  dueDate: string | null;
  assigneeId: string | null;
  workstream: string;
};

export type QuickAddTaskResult = {
  task: MyWorkTask;
  created: boolean;
};

/** Every active place in the selected chapter, read through its existing RLS. */
export async function loadTaskPlaces(writer: MobileSessionWriter, chapterID: string): Promise<string[]> {
  const client = await writer.client();
  const names: string[] = [];
  const size = 200;
  for (let offset = 0; ; offset += size) {
    const { data, error } = await client.from('chapter_workstreams').select('id,name')
      .eq('chapter_id', chapterID).is('archived_at', null).order('name').order('id').range(offset, offset + size - 1);
    if (error) throw error;
    const rows = (data ?? []) as { id: string; name: string }[];
    names.push(...rows.map((row) => row.name));
    if (rows.length < size) return names;
  }
}

export async function createQuickAddTask(writer: MobileSessionWriter, fields: QuickAddFields, current: () => boolean, source?: MessageTaskSource): Promise<QuickAddTaskResult> {
  if (!isTaskTitle(fields.title) || (fields.dueDate !== null && !isTaskDate(fields.dueDate)) || !fields.workstream.trim()) {
    throw new TaskEditError('failed');
  }
  const client = await writer.client();
  if (!current()) throw new TaskEditError('unavailable');
  const args = {
    p_fields: { title: fields.title.trim(), status: fields.status, due_date: fields.dueDate, assignee_id: fields.assigneeId, workstream: fields.workstream },
  };
  const { data, error }: { data: unknown; error: unknown } = source
    ? await client.rpc('create_chapter_task_from_message', { ...args, p_kind: source.kind, p_id: source.id, p_chapter_id: source.chapterId, p_organization_id: source.organizationId })
    : await client.rpc('create_chapter_task', args);
  if (error) throw error;
  const payload = source && data && typeof data === 'object' && 'task' in data
    ? data as { task: unknown; created?: unknown }
    : null;
  const result = payload ? payload.task : data;
  const first: unknown = Array.isArray(result) ? result[0] : result;
  const task = first && typeof first === 'object' ? myWorkTaskFromRow(first as Record<string, unknown>) : null;
  if (!task) throw new Error('Task creation was not confirmed');
  return { task, created: payload ? Boolean(payload.created) : true };
}

/** A Postgres refusal rolled back the insert; a lost acknowledgement may not have. */
export function quickAddMayRetry(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? '');
  return ['42501', '22023', '23514', '23503', '23505', 'P0001'].includes(code);
}

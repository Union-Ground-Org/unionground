import { TaskEditError, taskEditFailure } from './taskEditing';
import type { MobileSessionWriter } from './supabase';

export type ArchivedTask = { id: string; title: string; archived_at: string };
export type TaskArchivePage = { tasks: ArchivedTask[]; nextCursor: ArchivedTask | null };

export async function loadTaskArchive(writer: MobileSessionWriter, cursor: ArchivedTask | null): Promise<TaskArchivePage> {
  const { data, error }: { data: unknown; error: unknown } = await (await writer.client()).rpc('list_archived_chapter_tasks', {
    p_before: cursor?.archived_at ?? null,
    p_before_id: cursor?.id ?? null,
  });
  if (error) throw new TaskEditError(taskEditFailure(error));
  if (!Array.isArray(data)) throw new TaskEditError('failed');
  const rows = data as ArchivedTask[];
  const tasks = rows.slice(0, 50);
  return { tasks, nextCursor: rows.length > 50 ? tasks.at(-1) ?? null : null };
}

export async function changeTaskArchive(writer: MobileSessionWriter, taskID: string, archived: boolean): Promise<void> {
  const client = await writer.client();
  const { data, error }: { data: unknown; error: unknown } = await (archived
    ? client.rpc('soft_delete_chapter_task', { p_task_id: taskID })
    : client.rpc('restore_chapter_task', { p_task_id: taskID }));
  if (error) throw new TaskEditError(taskEditFailure(error));
  if (!data || typeof data !== 'object') throw new TaskEditError('failed');
  if (archived ? !('id' in data) || data.id !== taskID : !('restored' in data) || data.restored !== true) {
    throw new TaskEditError('failed');
  }
}

export type ArchivedTaskFile = { id: string; label: string; archived_at: string };

export async function loadTaskFileArchive(writer: MobileSessionWriter, taskID: string, cursor: ArchivedTaskFile | null) {
  const { data, error }: { data: unknown; error: unknown } = await (await writer.client()).rpc('list_archived_chapter_task_parts', {
    p_task_id: taskID, p_kind: 'file', p_before: cursor?.archived_at ?? null, p_before_id: cursor?.id ?? null,
  });
  if (error) throw new TaskEditError(taskEditFailure(error));
  if (!Array.isArray(data)) throw new TaskEditError('failed');
  const files = (data as ArchivedTaskFile[]).slice(0, 50);
  return { files, nextCursor: data.length > 50 ? files.at(-1) ?? null : null };
}

export async function restoreTaskFile(writer: MobileSessionWriter, taskID: string, id: string): Promise<void> {
  const { data, error }: { data: unknown; error: unknown } = await (await writer.client()).rpc('restore_chapter_task_part', {
    p_task_id: taskID, p_kind: 'file', p_part_id: id,
  });
  if (error) throw new TaskEditError(taskEditFailure(error));
  if (!data || typeof data !== 'object' || !('id' in data) || data.id !== id) throw new TaskEditError('failed');
}

import { TaskEditError, taskEditFailure } from './taskEditing';
import type { MobileSessionWriter } from './supabase';
import type { ArchivedTaskFile } from './taskArchive';

// #12411: a removed case file is archived with its stored bytes. The case's
// member or covering coordinator can restore all archived files. An assigned
// steward can list and restore only their own; the server checks every call. Errors
// keep the task archive's reasons, so the attachment panel words them alike.
type ArchivedCaseFileRow = { id?: unknown; filename?: unknown; archivedAt?: unknown };

export async function canWriteAssignedStewardCaseFiles(writer: MobileSessionWriter, caseID: string): Promise<boolean> {
  const { data, error }: { data: unknown; error: { code: string } | null } = await (await writer.client())
    .rpc('can_write_assigned_steward_case_files', { p_case_id: caseID });
  // Older hosted databases keep the steward's attachment panel read only.
  if (error?.code === 'PGRST202') return false;
  if (error) throw new TaskEditError(taskEditFailure(error));
  return data === true;
}

export async function loadCaseFileArchive(writer: MobileSessionWriter, caseID: string, cursor: ArchivedTaskFile | null) {
  const { data, error }: { data: unknown; error: unknown } = await (await writer.client()).rpc('list_archived_member_case_files', {
    p_case_id: caseID, p_before: cursor?.archived_at ?? null, p_before_id: cursor?.id ?? null,
  });
  if (error) throw new TaskEditError(taskEditFailure(error));
  const page = data as { files?: unknown; nextCursor?: { before?: unknown; id?: unknown } | null } | null;
  if (!page || typeof page !== 'object' || !Array.isArray(page.files)) throw new TaskEditError('failed');
  const files: ArchivedTaskFile[] = (page.files as ArchivedCaseFileRow[]).map((row) => {
    if (typeof row?.id !== 'string' || typeof row.filename !== 'string' || typeof row.archivedAt !== 'string') throw new TaskEditError('failed');
    return { id: row.id, label: row.filename, archived_at: row.archivedAt };
  });
  const next = page.nextCursor;
  const nextCursor = next && typeof next.before === 'string' && typeof next.id === 'string'
    ? { id: next.id, label: '', archived_at: next.before } : null;
  return { files, nextCursor };
}

export async function restoreCaseFile(writer: MobileSessionWriter, id: string): Promise<void> {
  const { data, error }: { data: unknown; error: unknown } = await (await writer.client()).rpc('restore_member_case_file', { p_file_id: id });
  if (error) throw new TaskEditError(taskEditFailure(error));
  if (!data || typeof data !== 'object' || !('id' in data) || data.id !== id || !('restored' in data) || data.restored !== true) {
    throw new TaskEditError('failed');
  }
}

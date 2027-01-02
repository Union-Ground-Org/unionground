import {
  importBatchFilename, importFileRow, importRows, matchImportColumns, MEMBER_OPERATIONS_IMPORT_BATCH_ROWS, MEMBER_OPERATIONS_IMPORT_MAX_ROWS,
  memberImportPhonePreview, parseMemberOperationsCsv, validateMemberOperationsMapping,
} from '../../../../src/features/memberOperations/csv.js';
import { withReadDeadline } from '../lib/readDeadline';
import { businessRpc } from './businessWriters';
import { nativeRandomUUID } from './nativeRandomUUID';
import type { MobileSessionWriter } from './supabase';

// Record #16162: the website's import of member records (Member operations,
// Imports) on the phones, through the same server functions and limits. The
// file is read, mapped and checked on the phone; the server keeps the rows as
// a batch, checks them, and changes no member until the batch is imported.

// Only the import RPCs the phone calls; contract.js also lists website-only
// operational profile reads (get_member_operational_profile) that write to
// member_access_events and are never called on the phones.
const IMPORT_RPCS = {
  importBatches: 'list_member_import_batches',
  stageImport: 'stage_member_operations_import',
  validateImport: 'validate_member_operations_import',
  commitImport: 'commit_member_operations_import',
  archiveImport: 'archive_member_operations_import',
  findImportBatch: 'get_member_operations_import_batch_for_key',
};

export const IMPORT_MAX_ROWS: number = MEMBER_OPERATIONS_IMPORT_MAX_ROWS;
export const IMPORT_BATCH_ROWS: number = MEMBER_OPERATIONS_IMPORT_BATCH_ROWS;
export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const IMPORT_FIELDS: readonly string[] = [
  'member_id', 'email', 'member_number', 'job_title', 'department', 'work_location',
  'hire_date', 'membership_class', 'preferred_language', 'administrative_notes', 'phone', 'phone_sharing',
];

type Row = Record<string, string>;
// `names` keeps each column's name as the person wrote it.
export type ImportFile = { filename: string; headers: string[]; rows: Row[]; names: Record<string, string> };
export type ImportProblem = { reason: string; count?: number; max?: number; limit?: number };
export type PhoneEntry = { rowNumber: number; member: string; phone: string; sharing: 'private' | 'shared' | null; problem: string | null };
type UploadBatch = { key: string; start: number; end: number; id: string | null };
export type ImportUpload = {
  filename: string;
  mapping: Record<string, string>;
  rows: Row[];
  batches: UploadBatch[];
  // The last batch sent has no answer yet: the server is asked for it before
  // anything is sent again.
  uncertain: boolean;
};
export type ImportFailure = 'practice' | 'verification' | 'access' | 'refused' | 'unconfirmed' | 'gone' | 'failed';

export type ImportRun = {
  scope: string;
  picking: boolean;
  file: ImportFile | null;
  mapping: Record<string, string>;
  problem: ImportProblem | null;
  upload: ImportUpload | null;
  uploading: boolean;
  failure: ImportFailure | null;
  // The batches of the file uploaded last, in the order of its rows.
  uploaded: string[];
  // Raised after automatic post-upload checks finish, so a remounted screen reads again.
  checkedRevision: number;
};

// Android's file picker sends the app to the background, and every return
// checks the session again and mounts the page anew. So the file and its
// upload live here, for the one person, organization and sign-in that chose
// it, in memory only.
let run: ImportRun | null = null;
let pick = 0;
const listeners = new Set<() => void>();

function set(next: ImportRun | null) {
  run = next;
  for (const listener of listeners) listener();
}
function patch(scope: string, next: Partial<ImportRun>) {
  if (run?.scope === scope) set({ ...run, ...next });
}
export function subscribeImportRun(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function importRun(): ImportRun | null { return run; }

/** Drops the file and its upload: for another person or organization, and at sign-out. */
export function discardImportRun(keepScope?: string): void {
  if (!run || run.scope === keepScope) return;
  pick += 1;
  set(null);
}

// Sign-out and a lost session clear the rows with the app's protected copies.
let clearedAtSignOut = false;
async function clearAtSignOut() {
  if (clearedAtSignOut) return;
  clearedAtSignOut = true;
  const { registerProtectedExportCleanup } = await import('./attachments');
  registerProtectedExportCleanup(async () => { discardImportRun(); });
}

const EMPTY = { picking: false, file: null, mapping: {}, problem: null, upload: null, uploading: false, failure: null, uploaded: [], checkedRevision: 0 };

export function markImportChecked(scope: string): void {
  if (run?.scope !== scope) return;
  patch(scope, { checkedRevision: run.checkedRevision + 1 });
}

export function readImportFile(filename: string, text: string): ImportFile {
  return { filename, ...parseMemberOperationsCsv(text, { maxRows: IMPORT_MAX_ROWS }) as Omit<ImportFile, 'filename'> };
}

function problemOf(error: unknown): ImportProblem {
  const failure = (error ?? {}) as { code?: unknown; reason?: unknown; count?: number; max?: number; limit?: number };
  if (failure.code === 'csv_row_limit') return { reason: 'tooManyRows', count: failure.count, max: failure.max };
  return typeof failure.reason === 'string' ? { reason: failure.reason, limit: failure.limit } : { reason: 'unreadable' };
}

export async function chooseImportFile(scope: string, choose: () => Promise<{ filename: string; text: string } | null>): Promise<void> {
  if (run?.scope === scope && (run.picking || run.upload)) return;
  const ticket = ++pick;
  const before = run?.scope === scope ? run : null;
  set({ ...EMPTY, ...before, scope, picking: true });
  try {
    await clearAtSignOut();
    const chosen = await choose();
    if (ticket !== pick) return;
    // Closing the picker leaves what was chosen before.
    if (!chosen) { patch(scope, { picking: false }); return; }
    const file = readImportFile(chosen.filename, chosen.text);
    set({ ...EMPTY, scope, file, mapping: matchImportColumns('member', file.headers, file.rows) as Record<string, string> });
  } catch (error) {
    if (ticket === pick) set({ ...EMPTY, scope, problem: problemOf(error) });
  }
}

export function mapImportColumn(scope: string, header: string, field: string): void {
  if (run?.scope !== scope || run.upload) return;
  patch(scope, { mapping: { ...run.mapping, [header]: field }, failure: null });
}

/** The rows an upload sends: a blank cell is left out, so what is saved stays. */
export function mappedRows(file: ImportFile, mapping: Record<string, string>): Row[] {
  return importRows('member', file.rows, mapping) as Row[];
}

/** What the mapping still needs, as codes with the fields they name; empty when it can be uploaded. */
export function mappingProblems(mapping: Record<string, string>): { code: string; fields?: string[] }[] {
  return (validateMemberOperationsMapping('member', mapping) as { errors: { code: string; fields?: string[] }[] }).errors;
}

export function phonePreview(rows: Row[]): PhoneEntry[] {
  return memberImportPhonePreview(rows) as PhoneEntry[];
}

export function importFailure(error: unknown): ImportFailure {
  const { code, hint, message } = (error ?? {}) as { code?: unknown; hint?: unknown; message?: unknown };
  if (hint === 'shared-demo-practice-only') return 'practice';
  if (code === '42501') return typeof message === 'string' && /mfa/i.test(message) ? 'verification' : 'access';
  return code === '22023' || code === '23514' || code === '22P05' ? 'refused' : 'failed';
}

/** A call without the server's own code may still have arrived, or be running there. */
export const unanswered = (error: unknown): boolean => !(error as { code?: unknown } | null)?.code;

class ImportStop extends Error { constructor(readonly failure: ImportFailure) { super(failure); } }

async function keptBatch(writer: MobileSessionWriter, key: string): Promise<string | null> {
  let found: { id?: string; state?: string } | null;
  try {
    found = await withReadDeadline(businessRpc(writer, IMPORT_RPCS.findImportBatch, { p_idempotency_key: key })) as typeof found;
  } catch (error) {
    throw (error as { code?: unknown })?.code === '42501' ? error : new ImportStop('unconfirmed');
  }
  if (found === null) return null;
  if (found.id && ['uploaded', 'validated', 'failed', 'committed'].includes(found.state ?? '')) return found.id;
  throw new ImportStop(['discarded', 'missing'].includes(found.state ?? '') ? 'gone' : 'unconfirmed');
}

/** Uploads the chosen file, or goes on with an upload that stopped. Answers whether every row is with the server. */
export async function uploadImport(scope: string, writer: MobileSessionWriter, current: () => boolean): Promise<boolean> {
  if (run?.scope !== scope || run.uploading) return false;
  let upload = run.upload;
  if (!upload) {
    const { file, mapping } = run;
    if (!file || mappingProblems(mapping).length) return false;
    const rows = mappedRows(file, mapping);
    if (phonePreview(rows).some((entry) => entry.problem)) return false;
    upload = {
      filename: file.filename, mapping, rows, uncertain: false,
      batches: Array.from({ length: Math.ceil(rows.length / IMPORT_BATCH_ROWS) }, (_, index) => ({
        key: nativeRandomUUID(), start: index * IMPORT_BATCH_ROWS, end: Math.min(rows.length, (index + 1) * IMPORT_BATCH_ROWS), id: null,
      })),
    };
  }
  const keep = (next: ImportUpload) => { upload = next; patch(scope, { upload: next }); };
  patch(scope, { upload, uploading: true, failure: null });
  try {
    for (let index = 0; index < upload.batches.length; index += 1) {
      const batch = upload.batches[index]!;
      if (batch.id) continue;
      if (!current() || run?.scope !== scope) return false;
      let id = upload.uncertain ? await keptBatch(writer, batch.key) : null;
      if (!id) {
        const retry = upload.uncertain;
        // Set before the request: the app can be closed over an answer.
        keep({ ...upload, uncertain: true });
        try {
          const reply = await businessRpc(writer, IMPORT_RPCS.stageImport, {
            p_kind: 'member', p_mapping: upload.mapping, p_rows: upload.rows.slice(batch.start, batch.end),
            p_filename: upload.batches.length === 1 ? upload.filename.slice(0, 240) : importBatchFilename(upload.filename, batch.start + 1, batch.end) as string,
            p_idempotency_key: batch.key,
          }) as { id?: string } | null;
          id = reply?.id ?? null;
        } catch (error) {
          if (['22023', '23514', '42501'].includes(String((error as { code?: unknown })?.code))) {
            // The first try kept nothing. Before a second one is called
            // refused, the server says whether it kept the first.
            if (retry) id = await keptBatch(writer, batch.key);
            if (!id) {
              keep({ ...upload, uncertain: false });
              throw error;
            }
          } else if (!unanswered(error)) {
            // Any other definite server refusal (such as 22P05) checks once
            // whether the batch was kept; if not, clear uncertain so Start over opens.
            id = await keptBatch(writer, batch.key);
            if (!id) {
              keep({ ...upload, uncertain: false });
              throw error;
            }
          }
        }
        if (!id) throw new ImportStop('unconfirmed');
      }
      keep({ ...upload, uncertain: false, batches: upload.batches.map((item, at) => (at === index ? { ...item, id } : item)) });
    }
    if (run?.scope !== scope) return false;
    set({ ...EMPTY, scope, uploaded: upload.batches.map((batch) => batch.id!) });
    return true;
  } catch (error) {
    const failure = error instanceof ImportStop ? error.failure : importFailure(error);
    // Nothing of the file is with the server, or a batch of it was removed
    // there: the file can be changed or chosen again.
    const nothingKept = !upload.uncertain && upload.batches.every((batch) => !batch.id);
    patch(scope, { failure, ...(failure === 'gone' ? { ...EMPTY, failure } : nothingKept ? { upload: null } : {}) });
    return false;
  } finally {
    patch(scope, { uploading: false });
  }
}

/** Leaves the file. Rows already with the server stay there as batches. */
export function startOverImport(scope: string): void {
  if (run?.scope !== scope || run.uploading || run.upload?.uncertain) return;
  set({ ...EMPTY, scope, uploaded: (run.upload?.batches ?? []).flatMap((batch) => batch.id ?? []) });
}

export type ImportState = 'uploaded' | 'validated' | 'committed' | 'failed';
export type ImportRowError = { rowNumber: number; field: string; code: string; limit: string | null };
export type ImportBatch = { id: string; state: ImportState; filename: string; rowCount: number; validCount: number; errorCount: number; errors: ImportRowError[] };
export type ImportCursor = { createdAt: string; id: string };

const STATES: readonly string[] = ['uploaded', 'validated', 'committed', 'failed'];
const count = (value: unknown) => (Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : 0);
const words = (value: unknown, most: number) => (typeof value === 'string' ? value.slice(0, most) : '');

/** The member batches of one page. Grievance batches stay on the website. */
export async function listImportBatches(writer: MobileSessionWriter, before: ImportCursor | null = null): Promise<{ items: ImportBatch[]; next: ImportCursor | null }> {
  const page = await withReadDeadline(businessRpc(writer, IMPORT_RPCS.importBatches, {
    p_before_created_at: before?.createdAt ?? null, p_before_id: before?.id ?? null, p_limit: 20,
  })) as { items?: unknown; nextCursor?: ImportCursor | null } | null;
  if (!Array.isArray(page?.items)) throw new Error('Missing import list');
  const items = (page.items as Record<string, unknown>[]).flatMap((row): ImportBatch[] => {
    if (typeof row?.id !== 'string' || row.kind !== 'member' || !STATES.includes(String(row.state))) return [];
    return [{
      id: row.id, state: row.state as ImportState, filename: words(row.filename, 240),
      rowCount: count(row.rowCount), validCount: count(row.validCount), errorCount: count(row.errorCount),
      errors: (Array.isArray(row.errors) ? row.errors as Record<string, unknown>[] : []).slice(0, 100).map((error) => ({
        // The row of the person's own file, not of the batch it was uploaded in.
        rowNumber: importFileRow(row.filename, count(error.rowNumber)), field: words(error.field, 80), code: words(error.code, 80),
        // The server's own sentence is never shown; only the number in it is used.
        limit: / (?:is|are) limited to ([0-9,]+) characters$/u.exec(words(error.message, 240))?.[1]?.replaceAll(',', '') ?? null,
      })),
    }];
  });
  return { items, next: page.nextCursor ?? null };
}

export type ImportBatchReply = { id?: string; state?: string; reason?: string; errorCount?: number };
const batchCall = (name: string) => async (writer: MobileSessionWriter, id: string) => await businessRpc(writer, name, {
  p_batch_id: id, p_idempotency_key: nativeRandomUUID(),
}) as ImportBatchReply | null;
export const checkImportBatch = batchCall(IMPORT_RPCS.validateImport);
export const commitImportBatch = batchCall(IMPORT_RPCS.commitImport);
export const archiveImportBatch = batchCall(IMPORT_RPCS.archiveImport);

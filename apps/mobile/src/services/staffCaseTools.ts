import { isDemoPractice } from '../lib/demoPracticeAnswer';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { caseIsNewer, changedSaveDetail, sendWithVersion } from '../../../../src/lib/versionedRpc.js';
import type { MobileSessionWriter } from './supabase';

export const CASE_REMINDER_TITLE_MIN = 3;
export const CASE_REMINDER_TITLE_MAX = 200;
export const caseTextLength = (value: string) => Array.from(value.trim()).length;

export type StaffCaseFailure = 'practice' | 'signIn' | 'verification' | 'unavailable' | 'forbidden' | 'invalid'
  | 'lockout' | 'ineligible' | 'coordinatorOnly' | 'caseChanged' | 'unconfirmed';
export class StaffCaseError extends Error {
  /** `gone`: a read said that this person may no longer open the case. */
  constructor(readonly reason: StaffCaseFailure, readonly gone = false) { super(reason); }
}

export function staffCaseFailure(error: unknown): StaffCaseFailure {
  if (error instanceof WriterSessionChanged) return 'signIn';
  return error instanceof StaffCaseError ? error.reason : 'unconfirmed';
}

type RpcError = { code?: string; message?: string; details?: string };
type WriteReply = { data: unknown; error: RpcError | null; status: number };
export type StaffCaseRead<T> = { data: T | null; error: RpcError | null };

function refusal(error: RpcError, status: number): StaffCaseFailure {
  // A transport failure, rate limit or generic gateway reply does not prove
  // the database rolled back. Only recognized rejection replies do.
  if (status < 400 || status >= 500 || status === 429) return 'unconfirmed';
  if (isDemoPractice(error)) return 'practice';
  const { code, message = '', details } = error;
  if (caseIsNewer(error) || changedSaveDetail(error)) return 'caseChanged';
  if (status === 401 && /^PGRST30[123]$/.test(code ?? '')) return 'signIn';
  if (code === 'P0002' || (code === '42501' && /case unavailable|case not found/.test(message))) return 'unavailable';
  if (code === '42501' && /mfa required|step-up required|authentication required/.test(message)) return 'verification';
  if (code === '22023' && details === 'casework_restriction_self_lockout') return 'lockout';
  // #15200: restricting, lifting a restriction and granting access are
  // grievance coordinator actions; the server names the coordinator.
  if (code === '42501' && details === 'casework_access_coordinator_only') return 'coordinatorOnly';
  if ((code === '42501' || code === '22023') && /grantee|not eligible/.test(message)) return 'ineligible';
  if (code === '42501') return 'forbidden';
  if (code === '22023' || code === '23514') return 'invalid';
  return 'unconfirmed';
}

// A read right before or after a save. No row, or a refusal, means that the case is no
// longer this person's to open; anything else is a read that failed.
export function unreadableCase(error: RpcError | null, otherwise: StaffCaseFailure): StaffCaseError {
  const { code = '', message = '' } = error ?? {};
  if (/mfa required|step-up required|authentication required/.test(message)) return new StaffCaseError('verification');
  return ['PGRST116', 'P0002', '42501'].includes(code) ? new StaffCaseError('unavailable', true) : new StaffCaseError(otherwise);
}

export async function writeStaffCase(writer: MobileSessionWriter, name: string, args: Record<string, unknown>,
  confirms: (data: unknown) => boolean): Promise<void> {
  await answeredStaffCase(writer, name, args, confirms);
}

// The same save, with the server's own answer. `seen` names what the screen showed;
// a database that does not know that form yet gets the save without it (#16618).
export async function answeredStaffCase(writer: MobileSessionWriter, name: string, args: Record<string, unknown>,
  confirms: (data: unknown) => boolean, seen: Record<string, unknown> | null = null): Promise<unknown> {
  const client = await writer.client();
  const { data, error, status }: WriteReply = await sendWithVersion<WriteReply>((sent) => client.rpc(name, sent), args, seen);
  if (error) throw new StaffCaseError(refusal(error, status));
  if (!confirms(data)) throw new StaffCaseError('unconfirmed');
  return data;
}

export type ClosingNoticeAnswer = { caseId?: string; change?: string; member?: string | null; steward?: string | null };
// #16618: who was told of a closing or a reopening. Null when the server does not say
// it (a database without these notices): the screen then never claims that anybody was.
export function closingNotices(data: unknown): ClosingNoticeAnswer[] | null {
  const told = data && typeof data === 'object' ? (data as { told?: unknown }).told : null;
  return Array.isArray(told) ? told as ClosingNoticeAnswer[] : null;
}

export function isCaseReceipt(data: unknown, key: string, id: string): boolean {
  return !!data && typeof data === 'object' && (data as Record<string, unknown>)[key] === id;
}

export async function setStageChecklistItem(writer: MobileSessionWriter, itemID: string, completed: boolean) {
  await writeStaffCase(writer, 'casework_set_checklist_item', { p_item_id: itemID, p_completed: completed },
    (data) => isCaseReceipt(data, 'id', itemID));
}

type CaseRow = { id: string; status: string; updated_at?: string | null };
/** What the screen showed of the field it saves. */
export type ShownCaseField = {
  value: string; version: string | null;
  /** This person saved something else of the case, with an answer, since it was read here. */
  ownSave: boolean;
};

// #16618: a save replaces nothing the person has not seen. The case is read right before it,
// and the save names the version it was judged by, so nothing can come in between
// (20261221067245). That form has no defaults: what stays as it is, is named so.
export async function saveCaseField(writer: MobileSessionWriter, caseID: string, field: 'status', value: string, reason: string, shown: ShownCaseField | null) {
  let version: string | null = null;
  if (shown) {
    const client = await writer.client();
    const row: StaffCaseRead<CaseRow> = await client.from('member_cases').select('id,status,updated_at').eq('id', caseID).single();
    // Nothing is sent when this read fails: the person checks first, as after a lost answer.
    if (row.error || row.data?.id !== caseID) throw new StaffCaseError('unconfirmed');
    const now = row.data[field] ?? '';
    version = row.data.updated_at ?? null;
    // Somebody changed the case, maybe this person in a save without an answer. Nobody
    // can tell which, so it is shown before anything is replaced (12b, #16739).
    if (now !== shown.value || (version !== shown.version && !shown.ownSave)) throw new StaffCaseError('caseChanged');
  }
  return answeredStaffCase(writer, 'coordinator_update_case', { p_case_id: caseID, [`p_${field}`]: value, p_reason: reason.trim() },
    (data) => isCaseReceipt(data, 'id', caseID),
    version ? { p_status: null, p_articles: null, [`p_${field}`]: value, p_step: null, p_deadline: '-infinity', p_expected_updated_at: version } : null);
}

type IdentityVisibility = { private: boolean; canChange: boolean };
export async function loadIdentityVisibility(writer: MobileSessionWriter, caseID: string): Promise<IdentityVisibility | null> {
  const { data, error }: StaffCaseRead<unknown> = await (await writer.client()).rpc('get_grievance_identity_visibility', { p_case: caseID });
  if (error?.code === '42501' || error?.code === 'P0002') return null;
  if (error || !data || typeof data !== 'object' || !('private' in data) || !('canChange' in data)
    || typeof data.private !== 'boolean' || (data.canChange !== null && typeof data.canChange !== 'boolean')) throw new StaffCaseError('unavailable');
  const canChange = data.canChange === true;
  return { private: canChange && data.private, canChange };
}

export async function setCaseIdentityPrivate(writer: MobileSessionWriter, caseID: string, enabled: boolean) {
  await writeStaffCase(writer, 'set_grievance_identity_private', { p_case: caseID, p_private: enabled },
    (data) => !!data && typeof data === 'object' && 'updated' in data && data.updated === true);
}

export async function createFollowUpReminder(writer: MobileSessionWriter, caseID: string, title: string, at: Date) {
  const length = caseTextLength(title);
  if (length < CASE_REMINDER_TITLE_MIN || length > CASE_REMINDER_TITLE_MAX || !(at.getTime() > Date.now())) throw new StaffCaseError('invalid');
  await writeStaffCase(writer, 'create_my_case_reminder', { p_case_id: caseID, p_title: title.trim(), p_remind_at: at.toISOString(), p_recurrence: 'none' },
    (data) => isCaseReceipt(data, 'case_id', caseID));
}

export async function setFollowUpReminderStatus(writer: MobileSessionWriter, reminderID: string, action: 'completed' | 'dismissed') {
  await writeStaffCase(writer, 'casework_set_reminder_status', { p_reminder_id: reminderID, p_action: action, p_remind_at: null },
    (data) => isCaseReceipt(data, 'id', reminderID));
}

type ChecklistItem = { id: string; label: string; position: number; required: boolean; completed_at: string | null };
type Checklist = { id: string; title: string; casework_checklist_items: ChecklistItem[] };
type CaseClock = { id: string; time_zone: string | null; updated_at?: string | null };
type Reminder = { id: string; title: string; remind_at: string; status: string };

export async function loadStaffCaseTools(writer: MobileSessionWriter, caseID: string) {
  const client = await writer.client();
  const [row, checklists, reminders]: [StaffCaseRead<CaseClock>, StaffCaseRead<Checklist[]>, StaffCaseRead<Reminder[]>] = await Promise.all([
    client.from('member_cases').select('id,time_zone,updated_at').eq('id', caseID).single(),
    client.from('casework_checklists').select('id,title,casework_checklist_items(id,label,position,required,completed_at)').eq('case_id', caseID).order('created_at'),
    client.from('casework_reminders').select('id,title,remind_at,status').eq('case_id', caseID).eq('owner_user_id', writer.userId!).order('remind_at'),
  ]);
  if (row.error || row.data?.id !== caseID) throw unreadableCase(row.error, 'unavailable');
  if (checklists.error || !checklists.data || reminders.error || !reminders.data) throw new StaffCaseError('unavailable');
  return { version: row.data.updated_at ?? null, zone: row.data.time_zone ?? null,
    checklists: checklists.data.map((list) => ({ ...list, items: [...list.casework_checklist_items].sort((a, b) => a.position - b.position) })),
    reminders: reminders.data };
}

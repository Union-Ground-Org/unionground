import { sendWithVersion } from '../../../../src/lib/versionedRpc.js';
import { withReadDeadline } from '../lib/readDeadline';
import type { MobileSessionWriter } from './supabase';
import { answeredStaffCase, caseTextLength, closingNotices, isCaseReceipt, saveCaseField, StaffCaseError, unreadableCase, writeStaffCase, type ShownCaseField, type StaffCaseRead } from './staffCaseTools';

// BUG-UG-NATIVE-IOS-STEWARD-CANNOT-WORK-AN-ASSIGNED-CASE-20261117
// (#9091), part 4: the coordinator's case writes on the phone through the
// routines the website's coordinator case panel uses (src/lib/memberApi.js
// coordinatorAddCaseNote, coordinatorLogCaseContact, coordinatorUpdateCase):
// a case note, a logged contact (with the employer or anyone else) and
// another case deadline with a reason. Each needs the coordinator role, two-step
// verification and a case the coordinator can see. After each write the
// website records the updated_case access-history entry; the screen does the
// same through its acknowledgement callback and recordCaseAccess.
export type ContactType = 'phone' | 'email' | 'meeting' | 'letter' | 'other';
export const CONTACT_TYPES: readonly ContactType[] = ['phone', 'email', 'meeting', 'letter', 'other'];
export type ContactDirection = 'outbound' | 'inbound' | 'internal';
export const CONTACT_DIRECTIONS: readonly ContactDirection[] = ['outbound', 'inbound', 'internal'];
// #15869: with whom the contact was. The database keeps it since 20261221067259.
export type ContactParty = 'member' | 'management' | 'other';
export const CONTACT_PARTIES: readonly ContactParty[] = ['member', 'management', 'other'];
export const COORDINATOR_NOTE_MAX = 4000;
export const CONTACT_SUMMARY_MAX = 2000;
export const CHANGE_REASON_MAX = 1000;

// Every refusal the three routines raise gets its own reason:
//   42501 'coordinator role required'          -> coordinatorRole
//   42501 'case unavailable', and P0002        -> unavailable
//   42501 'mfa required'                       -> mfa
//   42501 'step-up required' (PIN session)     -> stepUp
//   any other 42501                            -> refused
//   22023 'note must be 1-4000 characters'     -> noteInvalid
//   22023 'invalid contact type', 'invalid contact direction' or
//         'summary must be 1-2000 characters'  -> contactInvalid
//   22023 'invalid contact time'               -> contactTime
//   22023 'invalid contact party'              -> contactWith
//   22023 'an internal contact is not with the member' -> contactInternalMember
//   22023 'contact retry does not match the original contact' -> failed: a contact
//     with this key is on the case already, so the screen looks for it
//   PT409 'case deadline changed'              -> deadlineChanged
//   22023 'deadline may only be extended'      -> deadlineChanged: an earlier day
//     goes through its own routine, so the case has a later date than was read
//   22023 'reason must be 1-1000 characters'   -> reasonInvalid
//   any other 22023 ('invalid status', a step change, articles too long),
//   which this screen never sends             -> invalid
//   anything else                              -> failed
// deadlineReplaced is the card's own: deadlineChanged on a Save again, when the
// first save may have gone through and been replaced since (#15869).
export type CoordinatorWriteFailure = 'coordinatorRole' | 'unavailable' | 'mfa' | 'stepUp' | 'refused' | 'noteInvalid'
  | 'contactInvalid' | 'contactTime' | 'contactWith' | 'contactInternalMember' | 'deadlineChanged' | 'deadlineReplaced' | 'reasonInvalid' | 'invalid' | 'failed';

export class CoordinatorWriteError extends Error {
  constructor(readonly reason: CoordinatorWriteFailure) {
    super(`Issue not saved (${reason}).`);
  }
}

export function coordinatorWriteFailure(error: { code?: string; message?: string }): CoordinatorWriteFailure {
  const message = String(error.message ?? '');
  switch (error.code) {
    case '42501':
      if (message.includes('coordinator role required')) return 'coordinatorRole';
      if (message.includes('case unavailable')) return 'unavailable';
      if (message.includes('mfa required')) return 'mfa';
      if (message.includes('step-up required')) return 'stepUp';
      return 'refused';
    case 'P0002': return 'unavailable';
    case 'PT409': return message.includes('case deadline changed') ? 'deadlineChanged' : 'failed';
    case '22023':
      if (message.includes('deadline may only be extended')) return 'deadlineChanged';
      if (message.includes('note must be')) return 'noteInvalid';
      if (message.includes('invalid contact type') || message.includes('invalid contact direction') || message.includes('summary must be')) return 'contactInvalid';
      if (message.includes('invalid contact time')) return 'contactTime';
      if (message.includes('contact retry does not match')) return 'failed';
      if (message.includes('invalid contact party')) return 'contactWith';
      if (message.includes('an internal contact is not with the member')) return 'contactInternalMember';
      if (message.includes('reason must be')) return 'reasonInvalid';
      return 'invalid';
    default: return 'failed';
  }
}

// `newer`: the form of the same write that a later database file brought. It goes
// first, and only a database that does not know it gets `name` with `args`; every
// other answer stands, a lost one included (versionedRpc.js).
async function call(writer: MobileSessionWriter, name: string, args: Record<string, unknown>, newer: { name: string; adds: Record<string, unknown> } | null = null): Promise<void> {
  const supabase = await writer.client();
  const { error } = await sendWithVersion((sent) => supabase.rpc(newer && sent !== args ? newer.name : name, sent), args, newer?.adds ?? null);
  if (error) throw new CoordinatorWriteError(coordinatorWriteFailure(error as { code?: string; message?: string }));
}

// The checks made before anything is sent (#9440 successor): the card runs
// them before it begins an attempt, so a refusal from here never reaches a
// write.
export function coordinatorNoteProblem(body: string): CoordinatorWriteFailure | null {
  const note = body.trim();
  return !note || note.length > COORDINATOR_NOTE_MAX ? 'noteInvalid' : null;
}
export function coordinatorContactProblem(input: { with: ContactParty | null | undefined; direction: ContactDirection; summary: string; contactedAt: Date }): CoordinatorWriteFailure | null {
  if (!input.with) return 'contactWith';
  if (input.with === 'member' && input.direction === 'internal') return 'contactInternalMember';
  const summary = input.summary.trim();
  if (!summary || summary.length > CONTACT_SUMMARY_MAX) return 'contactInvalid';
  // The server takes a time up to five minutes ahead (clock drift), not later.
  return input.contactedAt.getTime() > Date.now() + 5 * 60_000 ? 'contactTime' : null;
}
export function caseDeadlineChangeProblem(input: { reason: string }): CoordinatorWriteFailure | null {
  const reason = input.reason.trim();
  return !reason || reason.length > CHANGE_REASON_MAX ? 'reasonInvalid' : null;
}
// #15840: an earlier day is allowed, and the card asks once before it sends it.
export function deadlineMovesEarlier(currentDeadline: string | null, deadline: Date): boolean {
  return currentDeadline !== null && calendarDay(deadline) < currentDeadline;
}

export async function addCoordinatorCaseNote(writer: MobileSessionWriter, caseID: string, body: string): Promise<void> {
  const note = body.trim();
  const problem = coordinatorNoteProblem(body);
  if (problem) throw new CoordinatorWriteError(problem);
  await call(writer, 'coordinator_add_case_note', { p_case_id: caseID, p_body: note });
}

// `key` names this one contact: sent again under it after a lost answer, it is stored
// once. A database before 20261221067259 stores neither the key nor with whom it was.
export async function logCoordinatorCaseContact(writer: MobileSessionWriter, input: {
  caseID: string; with: ContactParty; type: ContactType; direction: ContactDirection; summary: string; contactedAt: Date; key: string;
}): Promise<void> {
  const summary = input.summary.trim();
  const problem = coordinatorContactProblem(input);
  if (problem) throw new CoordinatorWriteError(problem);
  await call(writer, 'coordinator_log_case_contact', {
    p_case_id: input.caseID,
    p_contact_type: input.type,
    p_direction: input.direction,
    p_summary: summary,
    p_contacted_at: input.contactedAt.toISOString(),
  }, { name: 'coordinator_log_case_contact_with', adds: { p_contact_with: input.with, p_operation_id: input.key } });
}

/** `differs`: it was sent under this key with another kind, direction, summary or party than these. */
export type OwnCaseContact = { type: string; contactedAt: string; differs?: true };

// Record 16114: after a lost answer, whether this person's contact is on the
// case. The database keeps the key it was sent under (#15869), so the entry with
// that key is this one and no other is, whatever its words. They can differ: after a
// lock the person enters them again, and the time is then another one too. Only a database without
// that column (42703) is looked through as before: the same person, case, moment, kind, direction and words are the same
// contact; one that differs in any of them, or that a colleague logged, is not.
// The words are compared here: they are too long for a request's address.
export async function findOwnCaseContact(writer: MobileSessionWriter, input: {
  caseID: string; key: string; with: ContactParty; type: ContactType; direction: ContactDirection; summary: string; contactedAt: Date;
}): Promise<OwnCaseContact | null> {
  if (!writer.userId) throw new Error('No signed-in person to read contacts for.');
  const { userId } = writer;
  const client = await writer.client();
  const byKey = await client.from('member_case_contacts')
    .select('contact_type,contacted_at,contact_with,direction,summary,log_operation_id')
    .eq('case_id', input.caseID).eq('coordinator_id', userId)
    .eq('log_operation_id', input.key).limit(1);
  const keeps = byKey.error?.code !== '42703';
  const { data, error } = keeps ? byKey : await client.from('member_case_contacts')
    .select('contact_type,contacted_at,summary')
    .eq('case_id', input.caseID).eq('coordinator_id', userId)
    .eq('contact_type', input.type).eq('direction', input.direction)
    .eq('contacted_at', input.contactedAt.toISOString())
    .order('created_at', { ascending: false }).limit(20);
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('The contacts could not be read.');
  const row = (data as Record<string, unknown>[]).find((item) => keeps || item.summary === input.summary.trim());
  if (!row) return null;
  const same = !keeps || (row.contact_with === input.with && row.contact_type === input.type
    && row.direction === input.direction && row.summary === input.summary.trim());
  const found: OwnCaseContact = { type: String(row.contact_type), contactedAt: String(row.contacted_at) };
  if (!same) found.differs = true;
  return found;
}

// Record 16114: after a lost answer, whether this person's change of the case
// deadline was made: the day it now has does not say who set it, the case's
// own change log does, with the person, the day and the reason. The log also
// keeps a change that was put back since (the member's own edit, an undone
// practice change), so the case itself must still have that day or one
// further in the direction of the change: later, or earlier when it was moved
// earlier (#15840).
export async function findOwnDeadlineChange(writer: MobileSessionWriter, input: { caseID: string; currentDeadline: string | null; deadline: Date; reason: string }): Promise<{ day: string } | null> {
  if (!writer.userId) throw new Error('No signed-in person to read changes for.');
  const day = calendarDay(input.deadline);
  const client = await writer.client();
  const { data, error } = await client.from('coordinator_case_audit')
    .select('after_value,reason')
    .eq('case_id', input.caseID).eq('actor_id', writer.userId).eq('action', 'case_updated')
    .order('id', { ascending: false }).limit(20);
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('The issue changes could not be read.');
  const row = (data as { after_value?: { deadline?: unknown } | null; reason?: unknown }[])
    .find((item) => item.after_value?.deadline === day && item.reason === input.reason.trim());
  if (!row) return null;
  const now = await readCaseDeadline(writer, input.caseID);
  if (now === null) return null;
  return (deadlineMovesEarlier(input.currentDeadline, input.deadline) ? now <= day : now >= day) ? { day } : null;
}

// The deadline now on the case. Read right before a change is sent (#15840):
// the server takes any later day, so a colleague's corrected, earlier date
// would be replaced by somebody who never saw it.
export async function readCaseDeadline(writer: MobileSessionWriter, caseID: string): Promise<string | null> {
  const held = await (await writer.client()).from('member_cases').select('deadline').eq('id', caseID).limit(1);
  if (held.error) throw held.error;
  const now = (Array.isArray(held.data) ? held.data as { deadline?: unknown }[] : [])[0];
  if (!now) throw new Error('The issue could not be read.');
  return typeof now.deadline === 'string' ? now.deadline : null;
}

// The calendar day the coordinator picked, as the case's date column holds it.
export function calendarDay(value: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

// Only the deadline and its reason are sent; the server keeps the status,
// step and contract articles as they are when they are left out.
// An earlier day goes through its own routine with the date the person saw, so
// a date a colleague saved meanwhile is refused, never moved unseen (#15840). A
// later day goes with that date too (#15869), null when the case had none. That form
// has no defaults: what this card leaves alone is named as unchanged.
export async function changeCaseDeadline(writer: MobileSessionWriter, input: { caseID: string; currentDeadline: string | null; deadline: Date; reason: string }): Promise<void> {
  const reason = input.reason.trim();
  const problem = caseDeadlineChangeProblem(input);
  if (problem) throw new CoordinatorWriteError(problem);
  const day = calendarDay(input.deadline);
  if (deadlineMovesEarlier(input.currentDeadline, input.deadline)) {
    await call(writer, 'coordinator_move_case_deadline_earlier', { p_case_id: input.caseID, p_expected_deadline: input.currentDeadline, p_deadline: day, p_reason: reason });
    return;
  }
  await call(writer, 'coordinator_update_case', { p_case_id: input.caseID, p_deadline: day, p_reason: reason }, {
    name: 'coordinator_update_case',
    adds: { p_expected_deadline: input.currentDeadline, p_expected_updated_at: null, p_status: null, p_step: null, p_articles: null },
  });
}

export type CaseOutcome = 'upheld' | 'settled' | 'withdrawn' | 'denied' | 'other';
export const CASE_OUTCOMES: readonly CaseOutcome[] = ['upheld', 'settled', 'withdrawn', 'denied', 'other'];
export type StaffCaseStatus = 'active' | 'resolved';
export const OUTCOME_SUMMARY_MAX = 4000;
export const ACCESS_REASON_MIN = 8;
export const ACCESS_REASON_MAX = 500;

type OutcomeRow = { outcome: CaseOutcome; summary: string; recorded_by: string | null; updated_at: string };
type OutcomeCase = { id: string; status: string; updated_at?: string | null; time_zone?: string | null };
/** What the screen showed: the version of the case, and when the outcome on it was recorded (null for none). */
export type SeenOutcome = { version: string | null; outcomeAt: string | null };

async function readOutcome(writer: MobileSessionWriter, caseID: string) {
  const client = await writer.client();
  const [stored, row]: [StaffCaseRead<OutcomeRow>, StaffCaseRead<OutcomeCase>] = await Promise.all([
    client.from('member_case_outcomes').select('outcome,summary,recorded_by,updated_at').eq('case_id', caseID).maybeSingle(),
    client.from('member_cases').select('id,status,updated_at,time_zone').eq('id', caseID).single(),
  ]);
  if (stored.error || row.error || row.data?.id !== caseID) throw new StaffCaseError('unavailable');
  return { stored: stored.data, row: row.data, resolved: row.data.status === 'resolved' };
}

// #16058: an outcome this person has not seen is never replaced. The case is read right
// before the save, and the save names the version of the case that was shown, so that
// nothing can come in between once the database compares it (20261221067245).
export async function recordFormalCaseOutcome(writer: MobileSessionWriter, caseID: string, outcome: CaseOutcome, summary: string, confirmed: boolean, seen: SeenOutcome | null) {
  if (!confirmed || !CASE_OUTCOMES.includes(outcome) || !caseTextLength(summary) || caseTextLength(summary) > OUTCOME_SUMMARY_MAX) throw new StaffCaseError('invalid');
  if (seen) {
    // Nothing is sent when this read fails: the person checks first, as after a lost answer.
    const { stored } = await readOutcome(writer, caseID).catch(() => { throw new StaffCaseError('unconfirmed'); });
    if (stored && stored.updated_at !== seen.outcomeAt) throw new StaffCaseError('caseChanged');
  }
  return closingNotices(await answeredStaffCase(writer, 'coordinator_record_case_outcome', { p_case_id: caseID, p_outcome: outcome, p_summary: summary.trim() },
    (data) => isCaseReceipt(data, 'caseId', caseID), seen?.version ? { p_expected_updated_at: seen.version } : null));
}

export async function changeStaffCaseStatus(writer: MobileSessionWriter, caseID: string, status: StaffCaseStatus, reason: string, shown: ShownCaseField | null) {
  if (!['active', 'resolved'].includes(status) || !caseTextLength(reason) || caseTextLength(reason) > CHANGE_REASON_MAX) throw new StaffCaseError('invalid');
  return closingNotices(await saveCaseField(writer, caseID, 'status', status, reason, shown));
}

export function validAccessReason(reason: string) {
  const length = caseTextLength(reason);
  return length >= ACCESS_REASON_MIN && length <= ACCESS_REASON_MAX;
}

/** What the restriction says, to tell a newer one from the one on screen. */
export const restrictionContent = (restricted: boolean, reason: string | null): string => (restricted ? `restricted: ${reason?.trim() ?? ''}` : 'none');

export async function setStaffCaseRestriction(writer: MobileSessionWriter, caseID: string, restricted: boolean, reason: string, shown: string) {
  if (restricted && !validAccessReason(reason)) throw new StaffCaseError('invalid');
  const row: StaffCaseRead<{ id: string; is_restricted: boolean; restriction_reason: string | null; restricted_at?: string | null }> = await (await writer.client())
    .from('member_cases').select('id,is_restricted,restriction_reason,restricted_at').eq('id', caseID).single();
  if (row.error || row.data?.id !== caseID) throw unreadableCase(row.error, 'unconfirmed');
  const now = restrictionContent(row.data.is_restricted, row.data.restriction_reason);
  // Stored already, or another one than the screen showed (saveCaseSettlement).
  if (now === restrictionContent(restricted, reason) || now !== shown) throw new StaffCaseError('caseChanged');
  // The RPC checks continued access against the locked row and rolls back
  // the whole restriction if it would lock out the current caller.
  await answeredStaffCase(writer, 'casework_set_restriction', { p_case_id: caseID, p_restricted: restricted, p_reason: restricted ? reason.trim() : '' },
    (data) => isCaseReceipt(data, 'id', caseID), { p_expected_restricted_at: row.data.is_restricted ? row.data.restricted_at ?? null : null });
}

export async function grantStaffCaseAccess(writer: MobileSessionWriter, caseID: string, personID: string, reason: string) {
  if (!validAccessReason(reason)) throw new StaffCaseError('invalid');
  if (personID === writer.userId) throw new StaffCaseError('ineligible');
  await writeStaffCase(writer, 'casework_grant_access', { p_case_id: caseID, p_grantee_user_id: personID, p_reason: reason.trim() },
    (data) => isCaseReceipt(data, 'case_id', caseID) && isCaseReceipt(data, 'grantee_user_id', personID));
}

type CaseGrant = { id: string; grantee_user_id: string };

export async function revokeStaffCaseAccess(writer: MobileSessionWriter, grant: CaseGrant) {
  // Another manager must remove your own grant; losing this grant could
  // prevent you from seeing the case or confirming the result.
  if (grant.grantee_user_id === writer.userId) throw new StaffCaseError('lockout');
  await writeStaffCase(writer, 'casework_revoke_access', { p_grant_id: grant.id }, (data) => isCaseReceipt(data, 'id', grant.id));
}

export async function loadStaffCaseStatus(writer: MobileSessionWriter, caseID: string) {
  const result: StaffCaseRead<{ id: string; status: string; updated_at?: string | null }> = await (await writer.client()).from('member_cases').select('id,status,updated_at').eq('id', caseID).single();
  if (result.error || result.data?.id !== caseID) throw unreadableCase(result.error, 'unavailable');
  return { status: result.data.status, version: result.data.updated_at ?? null };
}

export async function loadFormalCaseOutcome(writer: MobileSessionWriter, caseID: string) {
  const { stored, row, resolved } = await readOutcome(writer, caseID);
  const scope = { resolved, timeZone: row.time_zone ?? null, seen: { version: row.updated_at ?? null, outcomeAt: stored?.updated_at ?? null } };
  if (!stored) return { ...scope, recorded: null };
  const author = stored.recorded_by;
  const mine = !!author && author === writer.userId;
  // The outcome waits for the name only so long: a read that hangs held the whole form back.
  const names = !author || mine ? null : await withReadDeadline(loadStaffCaseGrantors(writer, [author]), 5_000).catch(() => null); // swallow-ok: without the name the screen says the role; the outcome and its time stay.
  const by: 'nobody' | 'me' | 'colleague' = !author ? 'nobody' : mine ? 'me' : 'colleague';
  return { ...scope, recorded: { outcome: stored.outcome, summary: stored.summary, updatedAt: stored.updated_at,
    by, name: author ? names?.get(author) ?? null : null } };
}

export async function loadStaffCaseAccess(writer: MobileSessionWriter, caseID: string) {
  const client = await writer.client();
  const row: StaffCaseRead<{ id: string; is_restricted: boolean; restriction_reason: string | null; time_zone: string | null }> = await client.from('member_cases').select('id,is_restricted,restriction_reason,time_zone').eq('id', caseID).single();
  if (row.error || row.data?.id !== caseID || typeof row.data.is_restricted !== 'boolean') throw unreadableCase(row.error, 'unavailable');
  const scope = { caseID: row.data.id, timeZone: row.data.time_zone };
  if (!row.data.is_restricted) return { ...scope, restricted: false, reason: null, grants: [] };
  const grants: StaffCaseRead<(CaseGrant & { granted_at: string; granted_by: string; reason: string })[]> =
    await client.from('casework_access_grants').select('id,grantee_user_id,granted_at,granted_by,reason').eq('case_id', caseID).is('revoked_at', null).order('granted_at');
  if (grants.error || !grants.data) throw new StaffCaseError('unavailable');
  return { ...scope, restricted: true, reason: row.data.restriction_reason, grants: grants.data };
}

// Whether the case is restricted, for a steward who cannot change it (#15200).
export async function loadStaffCaseRestriction(writer: MobileSessionWriter, caseID: string) {
  const row: StaffCaseRead<{ id: string; is_restricted: boolean }> = await (await writer.client()).from('member_cases').select('id,is_restricted').eq('id', caseID).single();
  if (row.error || row.data?.id !== caseID || typeof row.data.is_restricted !== 'boolean') throw new StaffCaseError('unavailable');
  return { caseID: row.data.id, restricted: row.data.is_restricted };
}

export async function loadStaffCaseGrantors(writer: MobileSessionWriter, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  // Read only names that profile RLS already allows, for grantors on this case.
  const result: StaffCaseRead<{ id: string; full_name: string }[]> =
    await (await writer.client()).from('member_profiles').select('id,full_name').in('id', ids);
  if (result.error || !result.data) throw new StaffCaseError('unavailable');
  return new Map(result.data.map((row) => [row.id, row.full_name]));
}

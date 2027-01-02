// BUG-UG-NATIVE-COORDINATOR-ROLE-SHOWS-NO-CASE-QUEUE-20261118 (,
// part 2): a Grievance Coordinator assigns or changes a case's steward on the
// phone through the website's own reads and write (src/lib/memberApi.js
// loadCaseAssignmentCandidates and assignMemberCase; the updated_case
// access-history entry after it is the case screen's, through
// caseAccessHistory.recordCaseAccess). The server decides
// every rule: list_member_case_assignment_candidates and assign_member_case
// admit a coordinator or administrator, at chapter or organization scope, and
// assign_member_case refuses a steward outside the case's scope (23514).
import type { PostgrestSingleResponse } from '@supabase/supabase-js';
import { changedSaveDetail, sendWithVersion } from '../../../../src/lib/versionedRpc.js';
import type { MobileSessionWriter } from './supabase';

// assign_member_case's "leave this role unchanged" intent, as the website's
// bulk Assign panel sends it (ASSIGN_LEAVE_UNCHANGED).
export const ASSIGN_LEAVE_UNCHANGED = '00000000-0000-0000-0000-000000000000';

// `refusals`: why the save would refuse this person in a role (#15957). Left out
// by a database that does not say; everybody is then offered, as before.
export type CaseAssignmentCandidate = { userId: string; fullName: string | null; roles: string[]; refusals?: { [role: string]: string } };

export type CaseAssignmentState = {
  caseID: string;
  subjectUserID: string;
  organizationID: string | null;
  stewardUserID: string | null;
  stewards: CaseAssignmentCandidate[];
  coordinatorUserID?: string | null;
  coordinators?: CaseAssignmentCandidate[];
  // Everybody the server listed, in both roles.
  people?: CaseAssignmentCandidate[];
  // The server can refuse a save when the Steward changed since this read.
  comparesSteward?: true;
};

// The server's known refusals, kept so the screen can
// say why: 42501 is the coordinator role or two-step verification missing (or
// the member outside the caller's scope), P0002 a case the caller can no
// longer see, 23514 a steward outside the case's scope, PT409 a case whose
// steward changed since the card was read (#15639), or whose Grievance
// coordinator did ('coordinator-changed', #16618). Anything else is 'failed'.
export type CaseAssignmentRefusal = 'not-allowed' | 'not-found' | 'out-of-scope' | 'changed' | 'coordinator-changed' | 'failed';

type RefusedAnswer = { code: string; message: string; details?: string | null };

export class CaseAssignmentError extends Error {
  // `answer`: the server's refusal itself, for the reason it names (#15957).
  constructor(readonly reason: CaseAssignmentRefusal, readonly answer: RefusedAnswer | null = null) {
    super(`issue assignment refused: ${reason}`);
  }
}

export class CaseAssignmentSignInRefusal extends Error {
  constructor() {
    super('The service refused the sign-in for this issue assignment.');
  }
}

export function caseAssignmentRefusal(error: unknown): CaseAssignmentRefusal {
  if (error instanceof CaseAssignmentError) return error.reason;
  if (changedSaveDetail(error) === 'case_coordinator_changed') return 'coordinator-changed';
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  return code === '42501' ? 'not-allowed' : code === 'P0002' ? 'not-found' : code === '23514' ? 'out-of-scope' : code === 'PT409' ? 'changed' : 'failed';
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

// Null when this database gives no reasons.
function refusalReasons(value: unknown): { [role: string]: string } | null {
  if (!value || typeof value !== 'object') return null;
  const reasons: { [role: string]: string } = {};
  for (const [role, reason] of Object.entries(value as { [role: string]: unknown })) if (typeof reason === 'string') reasons[role] = reason;
  return reasons;
}

function candidates(data: unknown): CaseAssignmentCandidate[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((row) => {
    const record = row as Record<string, unknown>;
    const userId = text(record.userId);
    const fullName = text(record.fullName);
    const roles = Array.isArray(record.roles) ? record.roles.filter((role): role is string => typeof role === 'string') : [];
    const refusals = refusalReasons(record.refusals);
    return userId ? [{ userId, fullName: fullName?.trim() ? fullName : null, roles, ...(refusals ? { refusals } : {}) }] : [];
  });
}

// Use the same visible-name comparison as web case intake.
const INVISIBLE_NAME_CHARS = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Variation_Selector}]/gu;

export function assignmentNameKey(value: string | null): string {
  return (value ?? '').replace(INVISIBLE_NAME_CHARS, '').normalize('NFKC').replace(INVISIBLE_NAME_CHARS, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function safeAssignmentName(value: string | null): string | null {
  const key = assignmentNameKey(value);
  return key && !/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i.test(key) ? value : null;
}

export function selectableAssignees(people: CaseAssignmentCandidate[]): CaseAssignmentCandidate[] {
  const counts = new Map<string, number>();
  for (const person of people) {
    const key = assignmentNameKey(safeAssignmentName(person.fullName));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return people.filter((person) => {
    const key = assignmentNameKey(safeAssignmentName(person.fullName));
    return key !== '' && counts.get(key) === 1;
  });
}

export async function readCaseAssignmentCandidates(supabase: Awaited<ReturnType<MobileSessionWriter['client']>>, caseID: string) {
  const result = await supabase.rpc('list_member_case_assignment_candidates', { p_case_id: caseID });
  if (result.error) throw new CaseAssignmentError(caseAssignmentRefusal(result.error));
  return candidates(result.data);
}

export async function loadCaseAssignment(caseID: string, writer: MobileSessionWriter): Promise<CaseAssignmentState> {
  const supabase = await writer.client();
  const [caseResult, candidateResult, compared] = await Promise.all([
    supabase.from('member_cases').select('id,user_id,organization_id,steward_user_id,coordinator_user_id').eq('id', caseID).maybeSingle(),
    readCaseAssignmentCandidates(supabase, caseID),
    comparesSteward(supabase),
  ]);
  if (caseResult.error) throw new CaseAssignmentError(caseAssignmentRefusal(caseResult.error));
  const row = caseResult.data as Record<string, unknown> | null;
  const subjectUserID = text(row?.user_id);
  if (!row || text(row.id) !== caseID || !subjectUserID) throw new CaseAssignmentError('not-found');
  return {
    caseID,
    subjectUserID,
    organizationID: text(row.organization_id),
    stewardUserID: text(row.steward_user_id),
    stewards: candidateResult.filter((person) => person.roles.includes('steward')),
    coordinatorUserID: text(row.coordinator_user_id),
    coordinators: candidateResult.filter((person) => person.roles.includes('coordinator')),
    people: candidateResult,
    ...(compared ? { comparesSteward: true } : {}),
  };
}

export type AssignmentNotices = Record<string, unknown> | null;

// Writes the steward (null clears it) and leaves the coordinator as it is.
// Both answer who was told (#15811, src/lib/assignmentNoticeText.js), or null from
// a database that does not tell anybody yet.
export async function assignCaseSteward(writer: MobileSessionWriter, caseID: string, stewardUserID: string | null, expectedStewardUserID?: string | null): Promise<AssignmentNotices> {
  return assignCaseStaff(writer, caseID, { stewardUserID, ...(expectedStewardUserID !== undefined ? { expectedStewardUserID } : {}) });
}

// Whether this database has the chapter-scoped case calls, the assignment that
// compares the Steward among them. It asks about no case and changes nothing;
// only a clear "no such function" is a no. Read with the card, so the write is
// sent once, with the arguments that database takes (#8960).
async function comparesSteward(client: Awaited<ReturnType<MobileSessionWriter['client']>>): Promise<boolean> {
  try {
    const { error } = await client.rpc('casework_list_escalation_flags', { p_case_ids: [] });
    return !(error && ['PGRST202', '42883'].includes(error.code));
  } catch { return true; } // swallow-ok: no answer is not a no; the server decides at the save
}

export async function assignCaseStaff(writer: MobileSessionWriter, caseID: string, roles: {
  stewardUserID?: string | null; coordinatorUserID?: string | null;
  // The Steward the card showed: the server refuses when another one holds the
  // case by now. Left out, the save is not compared.
  expectedStewardUserID?: string | null;
  // The Grievance coordinator the card showed. Given with a new one, the case is
  // read right before the save, and a database that can compare them does so too.
  expectedCoordinatorUserID?: string | null;
}): Promise<AssignmentNotices> {
  if (roles.stewardUserID === undefined && roles.coordinatorUserID === undefined) {
    throw new TypeError('An explicit assignment change is required.');
  }
  const steward = roles.expectedStewardUserID;
  const coordinator = roles.expectedCoordinatorUserID;
  const comparesCoordinator = roles.coordinatorUserID !== undefined && coordinator !== undefined;
  const client = await writer.client();
  if (comparesCoordinator) {
    const read: PostgrestSingleResponse<Record<string, unknown> | null> =
      await client.from('member_cases').select('id,steward_user_id,coordinator_user_id').eq('id', caseID).maybeSingle();
    if (read.error) throw new CaseAssignmentError(caseAssignmentRefusal(read.error));
    const row = read.data;
    if (text(row?.id) !== caseID) throw new CaseAssignmentError('not-found');
    if (text(row?.coordinator_user_id) !== coordinator) throw new CaseAssignmentError('coordinator-changed');
    if (steward !== undefined && text(row?.steward_user_id) !== steward) throw new CaseAssignmentError('changed');
  }
  const { data, error, status } = await sendWithVersion<PostgrestSingleResponse<unknown>>((sent) => client.rpc('assign_member_case', sent), {
    p_case_id: caseID,
    p_steward: roles.stewardUserID === undefined ? ASSIGN_LEAVE_UNCHANGED : roles.stewardUserID,
    p_coordinator: roles.coordinatorUserID === undefined ? ASSIGN_LEAVE_UNCHANGED : roles.coordinatorUserID,
    ...(steward !== undefined ? { p_expected_steward_id: steward } : {}),
  }, comparesCoordinator && steward !== undefined ? { p_expected_coordinator_id: coordinator } : null);
  if (!error) return data && typeof data === 'object' ? data as Record<string, unknown> : null;
  if (status === 401 && (error.code === 'PGRST301' || error.code === 'PGRST302' || error.code === 'PGRST303')) {
    throw new CaseAssignmentSignInRefusal();
  }
  // Only use a coded refusal from a 4xx response other than a rate limit.
  // A lost reply or gateway error can leave a committed write unconfirmed.
  const refused = status >= 400 && status < 500 && status !== 429;
  throw new CaseAssignmentError(refused ? caseAssignmentRefusal(error) : 'failed', refused ? error : null);
}

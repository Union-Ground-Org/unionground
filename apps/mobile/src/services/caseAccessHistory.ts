// BUG-UG-NATIVE-STAFF-CASE-ACCESS-NEVER-RECORDED-IN-MEMBER-ACCESS-HISTORY-20261118
// (#9120): the entry a steward or coordinator leaves in a member's access
// history when they open or change that member's case on the phone. It is the
// website's write: record_member_access_event with the session's organization,
// the case's member as subject, entity type 'case' and the case id
// (src/features/accessHistory/adapter.js record; src/views/StewardView.jsx
// openCase and recordUpdate; src/views/CoordinatorView.jsx recordCaseEvent).
import type { NativeUiKey } from '../lib/nativeUiCopy';
import type { MobileSessionWriter } from './supabase';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';

export type CaseAccessAction = 'viewed_case' | 'updated_case';
type CaseAccessFailure = 'sign-in' | 'session-unverified' | 'mfa' | 'refused' | 'unconfirmed' | 'failed';
export type CaseAccessOutcome = 'recorded' | CaseAccessFailure;

export const CASE_VIEW_NOT_LOGGED = 'This record cannot open because its access could not be logged. Try again.';
export const CASE_UPDATE_NOT_LOGGED = 'The issue was saved, but its access-history entry could not be logged. Try again before making another change.';

export const CASE_ACCESS_FAILURE_COPY: Record<CaseAccessAction, Record<CaseAccessFailure, NativeUiKey>> = {
  viewed_case: {
    'sign-in': 'Sign in again to open this issue. Your sign-in was not accepted when we tried to record access.',
    'session-unverified': 'We couldn’t verify your session to record access to this issue. Try again.',
    mfa: 'Complete two-step verification so this issue can open and its access can be recorded.',
    refused: 'This issue can’t open because the access-history entry was refused.',
    unconfirmed: 'This issue can’t open because we couldn’t confirm its access-history entry. Check your connection and try again.',
    failed: CASE_VIEW_NOT_LOGGED,
  },
  updated_case: {
    'sign-in': 'The issue was saved. Sign in again to record its access-history entry.',
    'session-unverified': 'The issue was saved, but we couldn’t verify your session to send its access-history entry. Try again.',
    mfa: 'The issue was saved. Complete two-step verification to record its access-history entry.',
    refused: 'The issue was saved, but the server refused its access-history entry.',
    unconfirmed: 'The issue was saved, but we couldn’t confirm its access-history entry. Check your connection and try again.',
    failed: CASE_UPDATE_NOT_LOGGED,
  },
};

function classifyReceiptFailure(error: { code?: string; message?: string }, status: number): CaseAccessFailure {
  if (status === 0 || status === 502 || status === 503 || status === 504) return 'unconfirmed';
  if (status === 401 || error.code === 'PGRST301' || error.code === 'PGRST302' || error.code === 'PGRST303') return 'sign-in';
  if (error.code === '42501' && error.message === 'mfa required') return 'mfa';
  // The server uses the same refusal for caller and subject authorization.
  // Keep that distinction private when explaining the failure.
  if (error.code === '42501' || status === 403) return 'refused';
  if (status >= 400 && status < 500) return 'failed';
  return error.code && /^(?:[0-9A-Z]{5}|PGRST\d{3})$/.test(error.code) ? 'failed' : 'unconfirmed';
}

/**
 * Who a viewed_case entry was written for: the signed-in person, their sign-in
 * (a token refresh keeps it; a new sign-in does not), and the organization and
 * chapter selected when they opened the case. An entry belongs to this scope
 * and one case; another person, sign-in or selection writes its own.
 */
export function caseAccessScope(scope: {
  userID: string | null | undefined;
  sessionID: string | null;
  organizationID: string | null | undefined;
  chapterID: string | null | undefined;
}): string {
  return JSON.stringify([scope.userID ?? null, scope.sessionID, scope.organizationID ?? null, scope.chapterID ?? null]);
}

export type CaseAccessTarget = {
  caseID: string;
  /** The member whose case it is. */
  subjectUserID: string | null | undefined;
  actorUserID: string;
  organizationID: string | null | undefined;
};

/**
 * Writes one access-history entry and says whether it is in place. A staff
 * member's own case is no access to another member: the server refuses
 * self-subject entries, so nothing is written and the answer is recorded, as on
 * the website.
 */
export async function recordCaseAccess(writer: MobileSessionWriter, action: CaseAccessAction, target: CaseAccessTarget): Promise<CaseAccessOutcome> {
  const { caseID, subjectUserID, actorUserID, organizationID } = target;
  if (subjectUserID && subjectUserID === actorUserID) return 'recorded';
  if (!subjectUserID || !organizationID || !caseID) return 'failed';
  if (writer.userId !== actorUserID) return 'sign-in';
  // This can mean the local check could not reach the session at all.
  // It tells us the receipt was not sent, not why the session proof failed.
  const client = await writer.client().catch((error: unknown) => error instanceof WriterSessionChanged ? 'session-unverified' : 'failed');
  if (typeof client === 'string') return client;
  try {
    const { error, status } = await client.rpc('record_member_access_event', {
      p_expected_organization_id: organizationID,
      p_subject_user_id: subjectUserID,
      p_action: action,
      p_entity_type: 'case',
      p_entity_id: caseID,
    });
    return error ? classifyReceiptFailure(error, status) : 'recorded';
  } catch {
    return 'unconfirmed'; // swallow-ok: the screen reports the lost receipt, never a definite refusal
  }
}

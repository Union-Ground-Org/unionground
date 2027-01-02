import { businessRpcProvenance } from '../services/businessWriters';
import { replyReadsAsNoAnswer } from './fetchNoAnswer';
import type { NativeUiKey } from './nativeUiCopy';
import { ReadDeadlineError } from './readDeadline';

// The words the invitation desk shows when its list fails to load. It lives
// here so a test can send a real reply through the loader and this reading
// together (ledger 1516).
export function deskLoadFailure(error: unknown): NativeUiKey {
  if (error instanceof ReadDeadlineError) return 'The invitation list took too long to load. Try again.';
  const status = businessRpcProvenance(error)?.httpStatus
    ?? (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number' ? error.status : undefined);
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  const message = error && typeof error === 'object' && 'message' in error ? error.message : null;
  // Status 0 is any fetch that threw; only a lost connection names it (ledger 1516).
  if (status === 0 && replyReadsAsNoAnswer(status, code, message)) return 'Couldn’t reach the invitation service. Check your connection and try again.';
  // A gateway may send an error-shaped body; it cannot establish who has access.
  if (status !== undefined && status >= 500) return 'The invitation service couldn’t answer. Try again.';
  if (status === 429) return 'The invitation list received too many requests. Wait a moment, then try again.';
  if (status === 401 || code === 'PGRST301' || code === 'PGRST302' || code === 'PGRST303') return 'Sign in again to view invitations.';
  if (code === '42501') return 'Your account doesn’t have access to this invitation list.';
  if (status === 403) return 'The invitation service refused this request.';
  return 'Invitations didn’t load. Try again.';
}

import { readsAsLostConnection } from './fetchNoAnswer';
import { isCasePart } from './accessDoubt';
import type { NativeUiKey } from './nativeUiCopy';
import { isAuthoritativeReadRefusal, isReadRefusal } from './readRefusal';

// The words a case screen shows when loadCaseDetail fails. It lives here,
// beside the loader's other readers, so a test can send a real reply through
// the loader and this reading together (ledger 1495 a).
export function caseDetailLoadError(error: unknown): NativeUiKey {
  const fields = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown; status?: unknown } : null;
  const denied = isAuthoritativeReadRefusal(error);
  if (fields?.status === 401 || (isReadRefusal(error) && !denied)) return 'Sign in again to open this issue.';
  if (fields?.code === '42501' && fields.message === 'mfa required') return 'Complete two-step verification to open this issue.';
  // Refused for a part only (its updates, a deadline), it did not load, but the case itself is theirs.
  if (denied) return isCasePart(error) ? 'This issue didn’t load. Try again.' : 'Your account can’t open this issue.';
  // With no reply at all, Expo's fetch throws "fetch failed: …" (#13653); a
  // reply the server sent keeps its own message, whatever its words: the
  // loader keeps its HTTP status on the error (ledger 1495 a). The client puts
  // a fetch that threw at status 0, a certificate refusal and a refused
  // redirect among them, so status 0 is read by its words too (ledger 1506).
  if ((fields?.status === 0 || fields?.status === undefined) && typeof fields?.message === 'string' && !fields.code
    && readsAsLostConnection(fields.message)) {
    return 'This issue didn’t load. Check your connection and try again.';
  }
  return 'This issue didn’t load. Try again.';
}

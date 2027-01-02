import { isDemoPractice, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
// Member Support outcome notices carry their tone with the message so a
// refused write can never render in the success treatment. The screen owns the
// rendering; this module owns the decision, which is what the tests run.

import { asksForSignIn } from '../lib/sessionRestriction';
import { needsAlertReview, classifyEmergencyResolveError, classifyMemberSupportError, HANDOFF_PEOPLE_CHANGED, handoffPeopleChanged } from '../../../../src/features/memberSupport/index.js';
import { readsAsNoAnswer } from '../lib/fetchNoAnswer';

export type MemberSupportNoticeTone = 'success' | 'error';

/** `unread`: saved, but the page could not be read again after it (#16739). */
export type MemberSupportNotice = { message: string; tone: MemberSupportNoticeTone; alertBy?: string; unread?: boolean } | null;

/** Said after the result of such a save. The button stands at the top of the page. */
export const PAGE_MAY_BE_OLD = 'This page may be out of date. Press Refresh.';

export const ALERT_LIMIT = 'Committee alerts are limited to five an hour, and five were sent in the last hour. You can alert a committee member again by {time}.';

// A failed alert to a Steward says what became of the ALERT, beside its button.
// A refusal says that nobody was told; an answer that never came says that a
// Steward may not have it, and how to find out.
export const ALERT_NOT_SENT = 'Your alert was not sent. No committee member has been told. Send it again.';
export const ALERT_NOT_CONFIRMED = 'Your alert could not be confirmed. The committee may not have it. Check your connection, then press Check my alert.';
export const ALERT_NOT_ARRIVED = 'Your alert did not arrive. No committee member has been told. Send it again.';
// A later alert was refused while an earlier one still has no answer.
export const ALERT_EARLIER_OPEN = 'This alert was not sent. An earlier one may have arrived. Press Check my alert.';
// Several went out without an answer, and one of them is resolved by now.
export const ALERT_EARLIER_RESOLVED = 'An earlier alert of yours is resolved. Your last one may not have arrived. Send it again if you still need a committee member.';
export const ALERT_SENT_UNSHOWN = 'Your alert was sent, but this page could not show it. Press Check my alert.';
// The server took the alert and notified no one (the website's words, #13805).
export const ALERT_REACHED_NOBODY = 'No committee member could be notified. Your checklist and notes are saved, but nobody was told about this alert.';
// The server took the alert, notified no one, and left newer saved notes in place (#16060).
export const ALERT_REACHED_NOBODY_KEPT_NEWER = 'No committee member could be notified. Something newer was already saved, for example on another device, so the notes and steps from this screen were not saved with it.';

/** The fallback when the write outcome or refusal reason is unknown. */
export const MEMBER_SUPPORT_COMMIT_FAILURE = 'That change was not confirmed. Try again.';

export function successNotice(message: string): MemberSupportNotice {
  return message ? { message, tone: 'success' } : null;
}

export function failureNotice(message: string): MemberSupportNotice {
  return message ? { message, tone: 'error' } : null;
}

export function isFailureNotice(notice: MemberSupportNotice): boolean {
  return notice?.tone === 'error';
}

/**
 * #14110: a denial the server refused or did not confirm. The server refuses a
 * denial without a written reason ('accommodation denial needs a reason',
 * 22023), but the sealed write's transport answers every refusal and every
 * lost reply alike (SENSITIVE_DATA_UNAVAILABLE), so the words name the reason
 * without claiming the denial was refused.
 */
export const ACCOMMODATION_DENIAL_NOT_CONFIRMED = 'The denial was not confirmed. A denial needs a written reason the worker reads: check it, then try again.';
const ACCOMMODATION_DENIAL_FAILED = 'ACCOMMODATION_DENIAL_FAILED';

/** Marks a failed denial write so its notice names the reason. Sign-in, access and verification refusals keep their own words. */
export function accommodationDenialFailure(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return error;
  const code = 'code' in error ? error.code : undefined;
  const message = 'message' in error ? error.message : undefined;
  const reasonRefused = code === '22023' && message === 'accommodation denial needs a reason';
  return reasonRefused || code === 'SENSITIVE_DATA_UNAVAILABLE' ? { code: ACCOMMODATION_DENIAL_FAILED, message: '' } : error;
}

/** #15783: the server no longer accepts the member or the Steward of a handoff; the words name both, as the server does not say which. */
export const HANDOFF_PEOPLE_FAILURE = 'That worker or committee member can no longer be part of this handoff. Search again and choose who should receive it.';
export function handoffSendFailure(error: unknown): unknown {
  return handoffPeopleChanged(error) ? { code: HANDOFF_PEOPLE_CHANGED, message: '' } : error;
}

/** #16029: specific reasons a Steward or member could not resolve an emergency alert. */
export const EMERGENCY_RESOLVE_ERRORS: Record<string, string> = {
  changed: 'The alert changed. Review the latest alert before resolving it.',
  update_required: 'Update the app or reload the website before resolving this alert.',
  unconfirmed: 'We couldn’t confirm that this alert was resolved. Review the latest alert before trying again.',
  unavailable: 'Resolving alerts is unavailable right now. Try again later.',
  review_send: 'Check your latest alert. An earlier send does not confirm that these changes were saved.',
  already_resolved: 'This emergency alert has already been resolved.',
  mfa_required: 'Two-step verification is required on this session to resolve an emergency alert.',
  steward_required: 'Only an active committee member covering this worker in this campaign can resolve this emergency alert.',
  not_in_coverage: 'This open alert is no longer in the committee coverage for this campaign, or it was already closed.',
  not_open: 'This checklist does not have an open emergency alert.',
};

/** A save that stopped before it was sent, in the words the person reads (#15526). */
export class NothingSaved extends Error {}

function isServerCode(code: unknown): boolean {
  return typeof code === 'string' && /^(?:[0-9A-Z]{5}|PGRST\d+)$/.test(code);
}

function writeFailure(error: unknown, resolve = false): string {
  if (typeof error !== 'object' || error === null) return MEMBER_SUPPORT_COMMIT_FAILURE;
  if (error instanceof NothingSaved) return error.message;
  const code = 'code' in error ? error.code : undefined;
  const message = 'message' in error ? error.message : undefined;

  if (isDemoPractice(error)) return PRACTICE_ONLY;
  if (code === ACCOMMODATION_DENIAL_FAILED || (code === '22023' && message === 'accommodation denial needs a reason')) {
    return ACCOMMODATION_DENIAL_NOT_CONFIRMED;
  }
  if (code === HANDOFF_PEOPLE_CHANGED) return HANDOFF_PEOPLE_FAILURE;
  const emergencyReason: string | null = classifyEmergencyResolveError(error, { resolveAction: resolve });
  if (emergencyReason && EMERGENCY_RESOLVE_ERRORS[emergencyReason]) {
    return EMERGENCY_RESOLVE_ERRORS[emergencyReason];
  }
  if ((typeof code === 'string' && /^PGRST30[1-3]$/.test(code)) || (code === '42501' && asksForSignIn(message))) {
    return 'We couldn’t verify your sign-in. Sign in again to save this change.';
  }
  if (code === '42501') {
    return message === 'mfa required'
      ? 'This change needs two-step verification on this account, so nothing was saved.'
      : 'You don’t have access to save this change.';
  }
  if ((code === '22023' && (message === 'invalid emergency checklist' || message === 'invalid HR contact'))
    || code === '22007' || code === '22008') {
    return 'Check the details you entered before saving again.';
  }
  // PostgREST puts a fetch rejection in an error with an empty code. A direct
  // fetch throws instead: Expo's (the apps' fetch) a plain Error with its
  // "fetch failed: …" words, older ones a TypeError. A lost reply does not
  // tell us whether the server saved the change (#13635). A thrown error whose
  // code is not the database's (a SQLSTATE or PGRST code) is the client's own,
  // so its words decide (ledger 1464 b).
  if ((code === '' || (error instanceof Error && !isServerCode(code))) && typeof message === 'string'
    && readsAsNoAnswer(message)) {
    return 'Check your connection. We couldn’t confirm this change.';
  }
  return MEMBER_SUPPORT_COMMIT_FAILURE;
}

function alertFailure(error: unknown): string {
  if (needsAlertReview(error)) return EMERGENCY_RESOLVE_ERRORS.review_send!;
  if (isDemoPractice(error)) return PRACTICE_ONLY;
  if (typeof error !== 'object' || error === null) return ALERT_NOT_CONFIRMED;
  const code = 'code' in error ? error.code : undefined;
  const message = 'message' in error ? error.message : undefined;
  if ((typeof code === 'string' && /^PGRST30[1-3]$/.test(code)) || (code === '42501' && asksForSignIn(message))) {
    return 'Your alert was not sent. No committee member has been told. Sign in again, then send it.';
  }
  if (code === '42501') {
    return message === 'mfa required'
      ? 'Your alert was not sent. No committee member has been told. This account needs two-step verification first.'
      : 'Your alert was not sent. No committee member has been told. You don’t have access to send it here.';
  }
  if (code === '22023' && message === 'invalid emergency alert') {
    return 'Your alert was not sent. No committee member has been told. Check what you entered, then send it again.';
  }
  // The writer stops before anything leaves the phone; the database undoes a
  // write it answers with an error, unless the connection to it broke:
  // that alert may have landed.
  if ('name' in error && error.name === 'WriterSessionChanged') return ALERT_NOT_SENT;
  return isServerCode(code) && !/^(?:08|57P|PGRST001)/.test(String(code)) ? ALERT_NOT_SENT : ALERT_NOT_CONFIRMED;
}

/** The sentence of a write that went through, or what its answer makes of it. */
export type SuccessMessage = string | ((result: unknown) => string);

/** Distinguish write refusals from failures checking the workspace after a write. */
export async function settleMemberSupportCommit(
  operation: () => Promise<unknown>,
  success: SuccessMessage,
  afterWrite?: () => Promise<void>,
  alert = false,
  resolve = false,
): Promise<{ ok: boolean; notice: MemberSupportNotice; staleResolve?: boolean; changedAlert?: boolean; alertClosed?: boolean }> {
  let result: unknown;
  try {
    result = await operation();
  } catch (error) {
    if (classifyMemberSupportError(error) === 'rate_limited') {
      // The server gives no exact reset. Like the website, give an upper
      // bound, rounded up so the displayed minute is never too early.
      const minute = 60_000;
      const latest = Math.ceil((Date.now() + 60 * minute) / minute) * minute;
      return { ok: false, notice: { tone: 'error', message: ALERT_LIMIT, alertBy: new Date(latest).toISOString() } };
    }
    const emergencyReason: string | null = resolve ? classifyEmergencyResolveError(error, { resolveAction: true }) : null;
    const staleResolve = ['already_resolved', 'not_in_coverage', 'changed', 'unconfirmed', 'not_open'].includes(emergencyReason ?? '')
      || (alert && needsAlertReview(error));
    return {
      ok: false,
      notice: failureNotice(alert ? alertFailure(error) : writeFailure(error, resolve)),
      ...(staleResolve ? { staleResolve: true } : {}),
      ...(emergencyReason === 'changed' ? { changedAlert: true } : {}),
      ...(emergencyReason === 'already_resolved' || emergencyReason === 'not_open' ? { alertClosed: true } : {}),
    };
  }
  try {
    await afterWrite?.();
  } catch {
    // The write has its answer. A page that cannot be read after it takes nothing
    // back (#16739); an alert and a resolved one have words of their own.
    if (alert || resolve) return { ok: false, notice: failureNotice(alert ? ALERT_SENT_UNSHOWN : MEMBER_SUPPORT_COMMIT_FAILURE) };
  }
  return { ok: true, notice: successNotice(typeof success === 'function' ? success(result) : success) };
}

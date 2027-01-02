// #9462 (M2-11): a failed "Add to calendar" names only the cause the app can
// know. The press-time read says the record is gone when it found no row for
// this account (or the record can no longer go into a calendar: cancelled,
// started, no longer confirmed). Authorization checks report their own causes.
// An unreadable calendar record still gives the generic export failure.
import { readsAsNoAnswer } from './fetchNoAnswer';

const GONE = 'calendarRecordGone';

export class CalendarExportAuthorizationError extends Error {
  constructor(readonly reason: 'unverified' | 'two-step-required' | 'account-changed', message: string) {
    super(message);
    this.name = 'CalendarExportAuthorizationError';
  }
}

const authorizationFailureText: Record<'event' | 'appointment', Record<CalendarExportAuthorizationError['reason'], string>> = {
  event: {
    unverified: 'We couldn’t verify your sign-in to add this meeting to your calendar. Check your sign-in and connection, then try again.',
    'two-step-required': 'Complete two-step verification before adding this meeting to your calendar.',
    'account-changed': 'Your signed-in account changed before this meeting could be added. Reopen Meetings and try again.',
  },
  appointment: {
    unverified: 'We couldn’t verify your sign-in to add this one-on-one to your calendar. Check your sign-in and connection, then try again.',
    'two-step-required': 'Complete two-step verification before adding this one-on-one to your calendar.',
    'account-changed': 'Your signed-in account changed before this one-on-one could be added. Reopen One-on-ones and try again.',
  },
};

/** The error a press-time export read throws when the record itself is gone. */
export function calendarRecordGone(message: string): Error {
  return Object.assign(new Error(message), { [GONE]: true });
}

function isRecordGone(error: unknown): boolean {
  return typeof error === 'object' && error !== null && Reflect.get(error, GONE) === true;
}

export function calendarExportFailureText(error: unknown, record: 'event' | 'appointment'): string {
  if (error instanceof CalendarExportAuthorizationError) return authorizationFailureText[record][error.reason];
  const gone = isRecordGone(error);
  if (record === 'event') {
    return gone ? 'That meeting is no longer available.' : 'The meeting could not be added to your calendar. Check your connection and try again.';
  }
  return gone ? 'That one-on-one is no longer available.' : 'The one-on-one could not be added to your calendar. Check your connection and try again.';
}

function appointmentHistoryReadReason(error: unknown, status?: number) {
  const reply = typeof error === 'object' && error !== null ? error : {};
  const responseStatus: unknown = status ?? Reflect.get(reply, 'status');
  const code: unknown = Reflect.get(reply, 'code');
  const message: unknown = Reflect.get(reply, 'message');
  // Expo's "fetch failed: …" words count as no answer too (#13635). The client
  // puts every fetch that threw at status 0, a certificate refusal and a
  // refused redirect among them, so status 0 is read by its words, as a
  // missing status is (ledger 1509).
  if ((responseStatus === 0 || responseStatus === undefined) && !code && typeof message === 'string'
    && readsAsNoAnswer(message)) return 'connection';
  if (typeof responseStatus === 'number' && responseStatus >= 500) return 'service';
  if (responseStatus === 429) return 'rateLimit';
  if (responseStatus === 401 && (code === 'PGRST301' || code === 'PGRST302' || code === 'PGRST303')) return 'signIn';
  if ((responseStatus === 401 || responseStatus === 403) && code === '42501') {
    return message === 'history unavailable' ? 'unavailable' : 'access';
  }
  // This caller has an appointment ID, a fixed limit and both cursor fields or neither.
  // The RPC uses this reply when the caller or their two-step assurance cannot be verified.
  if (responseStatus === 400 && code === '22023' && message === 'history unavailable') return 'signInUnverified';
  return 'unknown';
}

export class AppointmentHistoryReadError extends Error {
  readonly reason: ReturnType<typeof appointmentHistoryReadReason>;

  constructor(error: unknown, status?: number) {
    super('One-on-one history could not be loaded.');
    this.reason = appointmentHistoryReadReason(error, status);
  }
}

const appointmentHistoryCopy: Record<AppointmentHistoryReadError['reason'], string> = {
  unavailable: 'That one-on-one history is no longer available.',
  connection: 'That one-on-one history could not be loaded. Check your connection and try again.',
  rateLimit: 'The service is limiting one-on-one history requests. Wait a moment and try again.',
  service: 'The service couldn’t load the one-on-one history. Try again in a moment.',
  signIn: 'Sign in again to load this one-on-one’s history.',
  access: 'Access to one-on-one history was refused. Return to One-on-ones.',
  signInUnverified: 'The service couldn’t verify your sign-in. Sign in again to load this one-on-one’s history.',
  unknown: 'That one-on-one history could not be loaded. Try again.',
};

export function appointmentHistoryFailureText(error: unknown): string {
  if (isRecordGone(error)) return appointmentHistoryCopy.unavailable;
  return appointmentHistoryCopy[error instanceof AppointmentHistoryReadError ? error.reason : appointmentHistoryReadReason(error)];
}

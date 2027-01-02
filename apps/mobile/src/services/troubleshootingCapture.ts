import { createActionTrail, createErrorReporter, endpointName } from '../../../../src/lib/actionTrail.js';
import type { RequestIdResult } from '../../../../src/lib/requestIds.js';
import type { Session } from '@supabase/supabase-js';
import { sessionIDFromAccessToken } from '../lib/sessionLineage';
import { nativeRandomUUID } from './nativeRandomUUID';

// REQ-UNIONGROUND-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
// (#12625, part 4b): the phone's action trail and error reports, the same
// shared rules as the web (src/lib/actionTrail.js). The trail is kept in
// memory: screens opened (by screen id), failed requests and render errors. The
// phone records no presses: it has no page-wide tap listener, and a screen
// change already shows where the person went. A report goes to
// public.record_client_error only while capture is on AND a signed-in sender
// is set. Capture starts off and nothing in this part turns it on: part 5
// reads the database switch, which stays off until the privacy release.
let captureOn = false;
type Login = { userID: string; sessionID: string; current: () => boolean };
type Sender = (report: unknown, login: Login | null) => unknown;
let sender: Sender | null = null;
let login: Login | null = null;

export function nativeAppVersion(load: () => { expoConfig?: { version?: string } | null } = () => require('expo-constants').default): string {
  try {
    const version = load()?.expoConfig?.version ?? '';
    return /^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/.test(version) ? version : 'app';
  } catch { // swallow-ok: without a readable version the report says "app"
    return 'app';
  }
}

// Read when the first report is built, never at import: modules that load
// the Supabase client must not load react-native (as with expo-crypto in
// requestIdFetch.ts).
export function nativePlatform(load: () => { Platform?: { OS?: string } } = () => require('react-native')): 'ios' | 'android' {
  try {
    return load()?.Platform?.OS === 'android' ? 'android' : 'ios';
  } catch { // swallow-ok: without a readable platform the report says "ios"
    return 'ios';
  }
}

// The session id comes from the phone's own UUID source, made on first use
// (#12660: the phone has no globalThis.crypto).
const trail = createActionTrail({ randomUUID: () => nativeRandomUUID() });
let reporter: ReturnType<typeof createErrorReporter> | null = null;
function nativeReporter(): ReturnType<typeof createErrorReporter> {
  reporter ??= createErrorReporter({
    trail,
    platform: nativePlatform(),
    version: () => nativeAppVersion(),
    enabled: () => captureOn && sender !== null,
    send: (report: unknown) => {
      const owner = login;
      return sender?.(report, owner && { ...owner, current: () => captureOn && owner.current() });
    },
  });
  return reporter;
}

export const nativeTroubleshootingTrail = trail;

// A writer can finish checking a session after the screen changed owners.
// Keep only the generation proven by that read, not the session itself.
export function nativeObservationGeneration(session: Session): number | null {
  try {
    return login?.current() && login.userID === session.user.id
      && login.sessionID === sessionIDFromAccessToken(session.access_token) ? trail.generation : null;
  } catch { // swallow-ok: missing ownership proof drops diagnostics only
    return null;
  }
}

export function setNativeTroubleshootingCapture(on: boolean): void {
  captureOn = on === true;
}

export function setNativeErrorReportSender(send: Sender | null): void {
  sender = typeof send === 'function' ? send : null;
}

let trailScope: string | undefined;
export function noteNativeScreen(screenId: string, scope?: string, owner?: Login): void {
  if (scope !== trailScope) {
    trail.reset();
    reporter = null;
    trailScope = scope;
    const generation = trail.generation;
    login = owner ? {
      ...owner,
      current: () => generation === trail.generation && owner.current(),
    } : null;
  }
  trail.notePage(screenId);
}

export function noteNativeError(error: unknown): void {
  if (login && !login.current()) return;
  nativeReporter().report({ error });
}

// A network error or a server error (5xx) is reported; any other refusal
// (4xx) is only noted on the trail.
export function noteNativeRequestResult({ id, url, status, ms, error }: RequestIdResult, page = trail.page): void {
  if (!page || (login && !login.current())) return;
  const endpoint = endpointName(url);
  // A report that failed to send is never itself reported (#12660).
  if (endpoint === 'rpc/record_client_error' || endpoint === 'rpc/submit_problem_report' || endpoint === 'rpc/prepare_problem_report') return;
  if (error) {
    nativeReporter().report({ kind: 'request-failed', page, error, endpoint, request: id, ms });
  } else if (typeof status === 'number' && Number.isInteger(status) && status >= 500) {
    nativeReporter().report({ kind: 'request-failed', page, error: { name: 'HttpError' }, status, endpoint, request: id, ms });
  } else if (typeof status === 'number' && Number.isInteger(status) && status >= 400) {
    trail.add({ kind: 'request-failed', page, endpoint, status, request: id, ms });
  }
}

export function resetNativeTroubleshootingCaptureForTests(): void {
  captureOn = false;
  sender = null;
  reporter = null;
  login = null;
  trailScope = undefined;
  trail.reset();
}

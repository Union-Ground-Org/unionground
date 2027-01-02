const AUTH_SERVER_ANSWER_UNAVAILABLE = 'Auth server answer is unavailable.';

const AUTH_TRANSPORT_NO_ANSWER = 'Auth transport returned no response.';
const AUTH_REQUEST_INTERRUPTED = 'Account security request was interrupted.';
export const MFA_SERVICE_UNAVAILABLE = 'Two-step sign-in is unavailable right now. Try again later.';

class UnreadableAuthRateLimit extends Error {}

// Auth-js preserves the parser error as originalError for unreadable 4xx
// responses but drops the HTTP status. Tag HTTP 429 only if that read fails.
function preserveUnreadableRateLimit(response: Response) {
  const readJson = response.json.bind(response);
  response.json = async (): Promise<unknown> => {
    try {
      return await readJson();
    } catch {
      throw new UnreadableAuthRateLimit('Auth answered with an unreadable rate-limit reply.');
    }
  };
}

// Auth-js folds a rejected fetch, our guard's 5xx and a failed 2xx body read
// into the same status-0 error. Only a pre-response marker means no answer.
// Unreadable 4xx refusals keep the regular code feedback except for an
// explicit rate limit that the transport observed.
export function authRequestFailureKind(error: unknown): 'no-answer' | 'unavailable' | 'rate-limited' | null {
  if (!(error instanceof Error)) return null;
  if (error.name === 'AuthApiError' && 'status' in error && error.status === 429) return 'rate-limited';
  if (error.name === 'AuthUnknownError' && 'originalError' in error
    && error.originalError instanceof UnreadableAuthRateLimit) return 'rate-limited';
  if (error.name !== 'AuthRetryableFetchError') return null;
  return 'status' in error && error.status === 0
    && (error.message === AUTH_TRANSPORT_NO_ANSWER || error.message === AUTH_REQUEST_INTERRUPTED)
    ? 'no-answer' : 'unavailable';
}

// Record 15119: React Native's fetch has no read timeout on Android, and the
// phone's writes wait for their answer with no read deadline (record 15068),
// as the website does. A database request (PostgREST, /rest/v1/) that has not
// answered after this long ends as a lost answer: the form that sent it shows
// its unconfirmed state with Discard instead of Saving… until the app
// restarts. Well above the 20-second read deadline, so a slow save that lands
// is still shown as saved. The bound covers the wait for the response, not a
// body read that stalls after it arrives. JavaScript timers also count time the
// app spends in the background. Storage and function calls are not bounded here.
export const REST_REQUEST_BOUND_MS = 90_000;
export const REST_REQUEST_TIMED_OUT = 'Network request timed out';

async function boundedRestRequest(transport: typeof fetch, input: RequestInfo | URL, init: RequestInit | undefined): Promise<Response> {
  const callerSignal = init?.signal ?? (typeof input === 'object' && 'signal' in input ? input.signal : undefined);
  if (callerSignal?.aborted) return transport(input, init);
  const controller = new AbortController();
  let rejectTimedOut!: (reason: Error) => void;
  const timedOut = new Promise<Response>((_resolve, reject) => { rejectTimedOut = reject; });
  const forwardAbort = () => controller.abort();
  callerSignal?.addEventListener('abort', forwardAbort, { once: true });
  // A TypeError with fetch's own words, so every caller reads it as no answer.
  // Reject before aborting, so a transport that rejects at once on abort cannot
  // win the race with its own AbortError.
  const timer = setTimeout(() => { rejectTimedOut(new TypeError(REST_REQUEST_TIMED_OUT)); controller.abort(); }, REST_REQUEST_BOUND_MS);
  try {
    // Race as well as abort: the native transport may ignore its signal.
    return await Promise.race([transport(input, { ...init, signal: controller.signal }), timedOut]);
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', forwardAbort);
  }
}

// The sign-in library renews an expired sign-in inside getSession(), so a read
// of the session can be a wait for the server. Sign-out names a missing answer
// (#16989): it hears of the renewal while it reads, and only then. A renewal
// that was already on its way counts as well; the library joins it.
type RenewalObserver = (phase: 'waiting' | 'no-answer' | 'local') => void;
const renewalObservers = new Set<RenewalObserver>();
let renewalsWaiting = 0;

export async function duringSessionRead<T>(observer: RenewalObserver | undefined, read: () => Promise<T>): Promise<T> {
  if (!observer) return read();
  if (renewalsWaiting > 0) observer('waiting');
  renewalObservers.add(observer);
  try { return await read(); }
  finally { renewalObservers.delete(observer); }
}

/** Keep the original HTTP status ahead of auth-js's error normalization. */
export function createFailClosedAuthFetch(backendUrl: string, transport: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  const authRoot = `${backendUrl.replace(/\/$/, '')}/auth/v1/`;
  const restRoot = `${backendUrl.replace(/\/$/, '')}/rest/v1/`;
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(restRoot)) return boundedRestRequest(transport, input, init);
    if (!url.startsWith(authRoot)) return transport(input, init);
    // A hung native fetch otherwise holds auth-js's process lock indefinitely,
    // so even a new session check queues behind the failed outage request.
    const callerSignal = init?.signal ?? (typeof input === 'object' && 'signal' in input ? input.signal : undefined);
    const cancelledError = () => Object.assign(new Error(AUTH_REQUEST_INTERRUPTED), { name: 'AbortError' });
    if (callerSignal?.aborted) throw cancelledError();
    const controller = new AbortController();
    let rejectCancelled!: (reason: Error) => void;
    const cancelled = new Promise<Response>((_resolve, reject) => { rejectCancelled = reject; });
    const cancel = () => { controller.abort(); rejectCancelled(cancelledError()); };
    callerSignal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, 10_000);
    const renewal = url.startsWith(`${authRoot}token?grant_type=refresh_token`);
    let answered = false;
    if (renewal) {
      renewalsWaiting += 1;
      for (const observer of renewalObservers) observer('waiting');
    }
    const send = async () => {
      try {
        return await transport(input, { ...init, signal: controller.signal });
      } catch {
        // The pinned SDK preserves only the thrown message when it normalizes
        // this error. Mark transport failures here, before it reads a body.
        throw new Error(AUTH_TRANSPORT_NO_ANSWER);
      }
    };
    try {
      // Race as well as abort: an unavailable native transport may ignore its
      // signal. Its eventual response cannot settle the expired Auth request.
      const response = await Promise.race([send(), cancelled]);
      answered = true;
      if (response.status >= 500) {
        // auth-js recognizes only some 5xx codes. Never let it parse an outage
        // body as session_not_found and remove the stored refresh lineage.
        const error = new Error(AUTH_SERVER_ANSWER_UNAVAILABLE);
        Object.assign(error, { status: response.status });
        throw error;
      }
      if (response.status === 429) preserveUnreadableRateLimit(response);
      return response;
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', cancel);
      if (renewal) {
        renewalsWaiting -= 1;
        for (const observer of renewalObservers) observer(answered ? 'local' : 'no-answer');
      }
    }
  };
}

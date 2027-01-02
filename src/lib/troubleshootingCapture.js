// The web app's action trail and error reports.
//
// The trail (src/lib/actionTrail.js) is kept in memory per login: page
// changes, presses on buttons and links, form sends (never what was typed),
// failed requests and errors. A report goes to public.record_client_error
// only while capture is on AND a signed-in sender is set. Capture starts off
// and nothing in this part turns it on: part 5 reads the database switch,
// which stays off until the owner's legal release publishes the privacy text.
import { createActionTrail, createErrorReporter, endpointName } from "./actionTrail.js";
import { requestIdFetch } from "./requestIds.js";
import { sessionIDFromAccessToken } from "./exactSessionStorage.js";
import { guardSignal } from "./transportGuard.js";

const REPORT_ENDPOINT = "rpc/record_client_error";
let captureOn = false;
let login = null;

export function buildVersion(doc = globalThis.document) {
  const sha = doc?.querySelector?.('meta[name="union-ground-build-sha"]')?.getAttribute("content") ?? "";
  return /^[0-9a-f]{7,40}$/u.test(sha) ? sha.slice(0, 12) : "web";
}

const trail = createActionTrail();
const localOnly = createErrorReporter({ trail, platform: "web" });

export const troubleshootingTrail = trail;

export function setTroubleshootingCapture(on) {
  captureOn = on === true;
}

// The app publishes its auth ref and generation before React commits. Check
// both, including while a replacement login is waiting for its layout effect.
export function bindTroubleshootingLogin({ operation, current, writer, capture }) {
  trail.reset();
  const generation = trail.generation;
  const matches = (session) => Boolean(operation.userId && operation.sessionLineage
    && session?.user?.id === operation.userId
    && sessionIDFromAccessToken(session.access_token) === operation.sessionLineage);
  const isCurrent = (origin) => {
    try {
      return generation === trail.generation && operation.isCurrent() && matches(current())
        && (origin === undefined || matches(origin));
    } catch { // swallow-ok: missing proof drops diagnostics, never the application request
      return false;
    }
  };
  const enabled = () => captureOn && isCurrent();
  // A fresh reporter also retires the previous login's dedupe and rate budget.
  const reporter = createErrorReporter({
    trail, platform: "web", version: () => buildVersion(), enabled,
    async send(report) {
      const checked = await writer.session();
      if (!enabled() || !matches(checked)) return;
      const client = capture(checked, { boundedTransport: true });
      // The SDK may still wait for its bearer after constructing the RPC.
      return client.rpc("record_client_error", { p_report: report })
        .abortSignal(guardSignal(new AbortController().signal, enabled));
    },
  });
  const owner = { isCurrent, reporter };
  login = owner;
  return () => {
    if (login !== owner) return;
    login = null;
    trail.reset();
  };
}

export function notePage(pageId) {
  trail.notePage(pageId);
}

export function noteError(error) {
  if (login && !login.isCurrent()) return;
  (login?.reporter ?? localOnly).report({ error });
}

// A settled request: a network error or a server error (5xx) is reported;
// any other refusal (4xx) is only noted on the trail, because sign-in
// refreshes, conflicts and refusals are often ordinary.
export function noteRequestResult({ id, url, status, ms, error } = {}, page = trail.page) {
  if (!page || (login && !login.isCurrent())) return;
  const reporter = login?.reporter ?? localOnly;
  const endpoint = endpointName(url);
  // A report that failed to send is never itself reported.
  if (endpoint === REPORT_ENDPOINT || endpoint === "rpc/submit_problem_report" || endpoint === "rpc/prepare_problem_report") return;
  if (error) {
    reporter.report({ kind: "request-failed", page, error, endpoint, request: id, ms });
  } else if (Number.isInteger(status) && status >= 500) {
    reporter.report({ kind: "request-failed", page, error: { name: "HttpError" }, status, endpoint, request: id, ms });
  } else if (Number.isInteger(status) && status >= 400) {
    trail.add({ kind: "request-failed", page, endpoint, status, request: id, ms });
  }
}

let installed = false;

// Page-wide listeners for presses, form sends and uncaught errors. A press
// names its control only through a data-ug-action label on the control or
// an ancestor; no text, value or address is read.
export function installTroubleshootingCapture(win = globalThis.window) {
  if (installed || !win?.document?.addEventListener) return false;
  installed = true;
  win.document.addEventListener("click", (event) => {
    const target = event.target?.closest?.("button, a, [role='button'], [data-ug-action]");
    if (!target) return;
    trail.add({ kind: "press", control: target.closest("[data-ug-action]")?.getAttribute("data-ug-action") ?? undefined });
  }, true);
  win.document.addEventListener("submit", (event) => {
    trail.add({ kind: "submit", control: event.target?.closest?.("[data-ug-action]")?.getAttribute("data-ug-action") ?? undefined });
  }, true);
  win.addEventListener?.("error", (event) => noteError(event?.error ?? { name: "Error" }));
  win.addEventListener?.("unhandledrejection", (event) => noteError(event?.reason ?? { name: "Error" }));
  return true;
}

function sameOriginApiPath(input, location) {
  try {
    const raw = typeof input === "string" ? input : input?.url ?? input?.href;
    const url = new URL(String(raw), location?.href ?? "https://app.invalid/");
    return url.origin === (location?.origin ?? url.origin) && url.pathname.startsWith("/api/");
  } catch { // swallow-ok: an address that cannot be read is passed to the original fetch untouched
    return false;
  }
}

export function trackedRequestFetch(transport, capturedSession) {
  const generation = () => trail.generation;
  const unobserved = requestIdFetch(transport);
  // A checked writer might have finished after another login took over.
  // Keep only the proven generation, never the mutable session or bearer.
  const origin = capturedSession === undefined ? undefined : trail.generation;
  if (origin !== undefined && !login?.isCurrent(capturedSession)) return unobserved;
  const wrapped = (input, init) => {
    // SDK token setup and each retry can outlive the creating login.
    if (origin !== undefined && origin !== trail.generation) return unobserved(input, init);
    // Let fetch reject in its usual way. Only an already-cancelled call is
    // known not to dispatch; an AbortError after dispatch is still meaningful.
    const signal = init?.signal === undefined ? input?.signal : init.signal;
    if (signal?.aborted) return unobserved(input, init);
    const page = !login || login.isCurrent() ? trail.page : null;
    return requestIdFetch(transport, { generation, onResult: result => noteRequestResult(result, page) })(input, init);
  };
  wrapped.transport = transport;
  return wrapped;
}

let apiInstalled = false;

// The web's own API calls (about 45 direct fetches) carry a request id too:
// only same-origin /api/ requests are wrapped; every other request goes to
// the browser's fetch unchanged. The API echoes the id and logs it with the
// route and status (api/_lib/http.js), so a failure can be found in the logs.
export function installApiRequestIds(win = globalThis.window) {
  if (apiInstalled || typeof win?.fetch !== "function") return false;
  apiInstalled = true;
  const original = win.fetch.bind(win);
  const tracked = trackedRequestFetch(original);
  win.fetch = (input, init) => (sameOriginApiPath(input, win.location) ? tracked(input, init) : original(input, init));
  return true;
}

export function resetTroubleshootingCaptureForTests() {
  captureOn = false;
  login = null;
  trail.reset();
  installed = false;
  apiInstalled = false;
}

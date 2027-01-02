import {
  applyDemoAnalyticsPreferenceFromUrl,
  clearDemoAnalyticsIdentifiers,
  DEMO_ANALYTICS_PREFERENCE_KEY,
  isDemoAnalyticsEnabled,
  notifyDemoAnalyticsListeners,
  recordAnalyticsChoice,
  setProductAnalyticsSignal,
} from "./analyticsPreference.js";
import { noteError } from "./troubleshootingCapture.js";
import { analyticsFlagValue } from "./posthogPrivacy.js";
import { APP_READY_MARK } from "./appReadyMark.js";

export { isDemoAnalyticsEnabled, productAnalyticsSignal, subscribeDemoAnalytics } from "./analyticsPreference.js";

// PERF-UG-FIRST-PAINT-OBSERVABILITY-DEFER-AND-CSS-SPLIT-20261028: Sentry
// and PostHog (src/lib/observability.js and the vendor-observability chunk) are
// off the first paint. They load through a dynamic import once the
// authenticated shell commits, or when the browser is idle on a public page or
// after an error. Calls made before then wait here, at most
// OBSERVABILITY_QUEUE_LIMIT of them, and replay in order through the same
// functions, so every privacy scrub and consent check applies exactly as if
// they had run at once.
export const OBSERVABILITY_QUEUE_LIMIT = 100;
// Never while the first screen loads. On a slow phone the browser's
// first idle moment (or the 3 s idle timeout) came before the ug:app-ready
// mark, and Sentry and PostHog (about 150 kB gzip) competed with the first
// screen. A public page's idle start now waits for the mark, at most this
// long. An error or diagnostic does not wait for it: a boot that hangs or dies
// before its first screen must not lose its report when the tab closes.
export const FIRST_SCREEN_LATEST_MS = 15_000;

const CONTEXT = "syncObservabilityContext";
const ANALYTICS_CALLS = new Set(["captureProductAction", "captureDemoAction"]);

let runtime = null;
let loading = null;
let idleScheduled = false;
let waitingForFirstScreen = false;
let earlyListeners = false;
const queue = [];
const flagListeners = new Set();

// Each entry is [kind, call]; call(runtime) makes the same call later.
function enqueue(name, call) {
  if (queue.length >= OBSERVABILITY_QUEUE_LIMIT) {
    // Drop the oldest capture rather than a context change, so the captures
    // that remain replay under the context they were raised in.
    const oldestCapture = queue.findIndex(([entry]) => entry !== CONTEXT);
    queue.splice(Math.max(oldestCapture, 0), 1);
  }
  queue.push([name, call]);
}

function forward(name, call) {
  if (runtime) return call(runtime);
  enqueue(name, call);
  return false;
}

export function startObservability() {
  loading ??= import("./observability.js").then(async (module) => {
    try { await module.initObservability(); } catch { /* monitoring never breaks the page */ }
    module.subscribeMemberFeatureFlags(() => flagListeners.forEach((listener) => listener()));
    stopEarlyListeners();
    while (queue.length) {
      const [name, call] = queue.shift();
      // A member action needs the hashed identity its replayed context has
      // just requested; calls made meanwhile queue behind it, in order.
      if (name === "captureProductAction") await module.memberIdentitySettled();
      try { call(module); } catch { /* monitoring never breaks the page */ }
    }
    runtime = module;
    return true;
  }, () => {
    // A chunk that failed to load is tried again on the next trigger.
    loading = null;
    return false;
  });
  return loading;
}

// Runs `run` once the app-ready mark exists, or FIRST_SCREEN_LATEST_MS from now
// for a page that never sets it. Without PerformanceObserver it runs at once.
function afterFirstScreen(run) {
  const performance = globalThis.performance;
  const Observer = globalThis.PerformanceObserver;
  if (typeof Observer !== "function" || typeof performance?.getEntriesByName !== "function"
    || performance.getEntriesByName(APP_READY_MARK).length) {
    run();
    return;
  }
  let done = false;
  let observer = null;
  const go = () => {
    if (done) return;
    done = true;
    observer?.disconnect();
    // A test page can be gone before the timer fires; nothing is left to report.
    if (typeof window === "undefined") return;
    window.clearTimeout(latest);
    run();
  };
  const latest = window.setTimeout(go, FIRST_SCREEN_LATEST_MS);
  try {
    observer = new Observer((list) => { if (list.getEntriesByName(APP_READY_MARK).length) go(); });
    observer.observe({ type: "mark", buffered: true });
  } catch {
    go(); // swallow-ok: a browser without mark observation starts as before
  }
}

function startAtIdle() {
  if (loading || idleScheduled) return;
  idleScheduled = true;
  const start = () => {
    idleScheduled = false;
    if (typeof window === "undefined") return; // the page is gone, as above
    startObservability();
  };
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(start, { timeout: 3000 });
  else window.setTimeout(start, 1);
}

// A public page waits for its first screen; an error (afterFirstScreen: false)
// starts at the next idle moment even while that wait is pending.
function startWhenIdle({ afterFirstScreen: waitForMark = true } = {}) {
  if (loading || typeof window === "undefined") return;
  if (!waitForMark) {
    startAtIdle();
    return;
  }
  if (waitingForFirstScreen || idleScheduled) return;
  waitingForFirstScreen = true;
  afterFirstScreen(() => {
    waitingForFirstScreen = false;
    startAtIdle();
  });
}

// Uncaught errors before the SDK has installed its own handlers.
function captureEarlyError(event) {
  const error = event.type === "unhandledrejection" ? event.reason : event.error;
  if (error == null) return;
  enqueue("captureViewError", (module) => module.captureViewError(error));
  startWhenIdle({ afterFirstScreen: false });
}

// Another tab changed the Product analytics switch before the runtime (and its
// own storage listener) loaded: nothing queued under the earlier choice may be
// sent under a later one, so queued analytics is discarded either way.
function followStoredChoice(event) {
  if (event.key !== null && event.key !== DEMO_ANALYTICS_PREFERENCE_KEY) return;
  discardQueuedAnalytics();
  const enabled = isDemoAnalyticsEnabled();
  if (!enabled || event.newValue === "true") clearDemoAnalyticsIdentifiers({ preserveSharedIdentity: enabled });
  setProductAnalyticsSignal(enabled);
  notifyDemoAnalyticsListeners();
}

function stopEarlyListeners() {
  if (!earlyListeners) return;
  window.removeEventListener("error", captureEarlyError);
  window.removeEventListener("unhandledrejection", captureEarlyError);
  window.removeEventListener("storage", followStoredChoice);
  earlyListeners = false;
}

// main.jsx, before the first render: the demo's ?sg_analytics= command is
// applied (and stripped from the address) now, as initObservability did.
export function bootObservability() {
  const command = applyDemoAnalyticsPreferenceFromUrl();
  if (!command && !isDemoAnalyticsEnabled()) clearDemoAnalyticsIdentifiers();
  if (typeof window === "undefined" || earlyListeners || runtime) return;
  window.addEventListener("error", captureEarlyError);
  window.addEventListener("unhandledrejection", captureEarlyError);
  window.addEventListener("storage", followStoredChoice);
  earlyListeners = true;
}

export function syncObservabilityContext(context = {}) {
  if (runtime) return runtime.syncObservabilityContext(context);
  enqueue(CONTEXT, (module) => module.syncObservabilityContext(context));
  // A member's session waits for the shell (startObservability); a settled
  // page with no member session is public and loads when idle.
  if (!context.authPending && !context.userId) startWhenIdle();
}

export function captureProductAction(action) {
  if (!runtime && !isDemoAnalyticsEnabled()) return false;
  return forward("captureProductAction", (module) => module.captureProductAction(action));
}

export function captureDemoAction(action, view = null) {
  if (!runtime && !isDemoAnalyticsEnabled()) return false;
  return forward("captureDemoAction", (module) => module.captureDemoAction(action, view));
}

// Diagnostics and errors are worth loading the runtime for, without waiting
// for the first screen.
function report(name, call) {
  if (!runtime) startWhenIdle({ afterFirstScreen: false });
  return forward(name, call);
}

export function captureSanitizedDiagnostic(diagnostic) {
  noteError({ name: diagnostic?.kind });
  return report("captureSanitizedDiagnostic", (module) => module.captureSanitizedDiagnostic(diagnostic));
}

export function captureViewError(error) {
  noteError(error);
  return report("captureViewError", (module) => module.captureViewError(error));
}

// Queued analytics and every context but the latest go; diagnostics stay.
function discardQueuedAnalytics() {
  let latestContextKept = false;
  for (let index = queue.length - 1; index >= 0; index -= 1) {
    const [name] = queue[index];
    if (name === CONTEXT && !latestContextKept) latestContextKept = true;
    else if (ANALYTICS_CALLS.has(name) || name === CONTEXT) queue.splice(index, 1);
  }
}

// Returns the new switch state. Before the SDK loads the choice is saved here
// and initObservability reads it; queued analytics from before the change is
// discarded, and only the latest context is kept, so nothing raised under the
// previous choice is sent under the new one.
export function setDemoAnalyticsEnabled(enabled, options = {}) {
  if (runtime) return runtime.setDemoAnalyticsEnabled(enabled, options);
  const { storage, onSaved = null } = options;
  const saved = recordAnalyticsChoice(storage, !enabled);
  if (!enabled) clearDemoAnalyticsIdentifiers({ storage });
  onSaved?.(saved);
  discardQueuedAnalytics();
  const active = Boolean(enabled) && isDemoAnalyticsEnabled({ storage });
  setProductAnalyticsSignal(active);
  notifyDemoAnalyticsListeners();
  return active;
}

// Member feature flags (#6248): each flag reads its default until the runtime
// has loaded and PostHog has served this member a value. An exposure is only
// ever recorded for a served value, so none is owed before then.
export function memberFeatureFlag(key) {
  return runtime ? runtime.memberFeatureFlag(key) : analyticsFlagValue(null, key);
}

export function subscribeMemberFeatureFlags(listener) {
  flagListeners.add(listener);
  return () => { flagListeners.delete(listener); };
}

export function reportMemberFlagExposure(key) {
  return runtime ? runtime.reportMemberFlagExposure(key) : false;
}

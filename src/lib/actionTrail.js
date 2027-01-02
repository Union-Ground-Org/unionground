// The short action trail and the error report, shared by
// the web and phone apps. The trail lives in memory only: the last 30 steps
// or the last 10 minutes, whichever is shorter. A step holds labels and
// numbers only (kind, page id, seconds since the trail began, a control
// label, an endpoint name, status, duration, request id, error class), with
// the same patterns public.record_client_error applies on the server
// (supabase/migrations/20261206095000_troubleshooting_error_reports.sql), so
// typed text, form values, names and addresses never enter it. It leaves the
// device only when enabled, with an error or a voluntary report.
import { isRequestId, newRequestId } from "./requestIds.js";

const TRAIL_KINDS = Object.freeze(["screen", "press", "submit", "request-failed", "error"]);
const TRAIL_MAX_ENTRIES = 30;
export const TRAIL_MAX_AGE_MS = 10 * 60 * 1000;

const KINDS = new Set(TRAIL_KINDS);
const PAGE_ID = /^[wp]\.[a-z0-9]+(?:[.-][a-z0-9]+)*$/u;
const LABEL = /^[a-z0-9][a-z0-9_-]{0,63}$/u;
const ENDPOINT = /^[a-z0-9][a-z0-9_/.-]{0,79}$/u;
const ERROR_CLASS = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/u;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/u;
const DIGIT_RUN = /[0-9]{4,}/u;
const PLATFORMS = new Set(["web", "ios", "android"]);

const text = (value) => (typeof value === "string" ? value : "");
const wholeNumber = (value, max) => (Number.isInteger(value) && value >= 0 && value <= max ? value : undefined);

export function isPageId(value) {
  return typeof value === "string" && value.length <= 80 && PAGE_ID.test(value) && !DIGIT_RUN.test(value);
}

function label(value, pattern) {
  const candidate = text(value);
  return pattern.test(candidate) && !DIGIT_RUN.test(candidate) ? candidate : undefined;
}

export function errorClassOf(error) {
  const name = text(error?.name) || text(error?.constructor?.name);
  return ERROR_CLASS.test(name) && !DIGIT_RUN.test(name) ? name : "Error";
}

// The endpoint a request went to, by name only: an RPC, a table, an Auth or
// Storage action or an API route. Never a query, an id or a file path.
export function endpointName(url) {
  let path;
  try {
    path = new URL(String(url), "https://endpoint.invalid").pathname.toLowerCase();
  } catch { // swallow-ok: an address that cannot be read names no endpoint
    return undefined;
  }
  const parts = path.split("/").filter(Boolean);
  let name;
  if (parts[0] === "rest" && parts[2] === "rpc" && parts[3]) name = `rpc/${parts[3]}`;
  else if (parts[0] === "rest" && parts[2]) name = `rest/${parts[2]}`;
  else if (parts[0] === "auth" && parts[2]) name = `auth/${parts[2]}`;
  else if (parts[0] === "storage" && parts[2]) name = `storage/${parts[2]}`;
  else if (parts[0] === "functions" && parts[2]) name = `functions/${parts[2]}`;
  else if (parts[0] === "api" && parts[1]) name = `api/${parts[1]}`;
  return label(name, ENDPOINT);
}

// One trail step rebuilt from allowed keys only; null when its kind or page
// id is not one the server would keep.
export function cleanTrailEntry(entry, seconds) {
  if (!entry || typeof entry !== "object" || !KINDS.has(entry.kind) || !isPageId(entry.page)) return null;
  const clean = { kind: entry.kind, page: entry.page };
  const t = wholeNumber(seconds, 86400);
  if (t !== undefined) clean.t = t;
  const control = label(entry.control, LABEL);
  if (control) clean.control = control;
  const endpoint = label(entry.endpoint, ENDPOINT);
  if (endpoint) clean.endpoint = endpoint;
  const status = wholeNumber(entry.status, 599);
  if (status !== undefined) clean.status = status;
  const ms = wholeNumber(entry.ms, 999999);
  if (ms !== undefined) clean.ms = ms;
  if (isRequestId(entry.request)) clean.request = entry.request;
  const error = label(entry.error, ERROR_CLASS);
  if (error) clean.error = error;
  return clean;
}

// The session id is made on first use, never at creation: the phone has no
// globalThis.crypto, and a module that builds its trail at import must never
// throw. Without a random source the trail has no session
// and no report is built, but the trail itself still works.
function sessionIdOrNull(randomUUID) {
  try {
    return newRequestId(randomUUID);
  } catch { // swallow-ok: without a random source there is no session id and no report
    return null;
  }
}

export function createActionTrail({ now = () => Date.now(), randomUUID } = {}) {
  let session;
  let generation = 0;
  let started = now();
  let steps = [];
  let page = null;
  const prune = () => {
    const oldest = now() - TRAIL_MAX_AGE_MS;
    steps = steps.filter((step) => step.at >= oldest).slice(-TRAIL_MAX_ENTRIES);
  };
  return {
    get generation() { return generation; },
    reset() {
      generation += 1;
      session = undefined;
      started = now();
      steps = [];
      page = null;
    },
    get session() {
      if (session === undefined) session = sessionIdOrNull(randomUUID);
      return session;
    },
    get page() { return page; },
    // The page or screen now on view; a change adds a "screen" step.
    notePage(id) {
      if (!isPageId(id) || id === page) return;
      page = id;
      this.add({ kind: "screen" });
    },
    add(entry) {
      const at = now();
      const clean = cleanTrailEntry({ page, ...entry }, Math.floor((at - started) / 1000));
      if (!clean) return false;
      steps.push({ at, clean });
      prune();
      return true;
    },
    snapshot() {
      prune();
      return steps.map((step) => ({ ...step.clean }));
    },
  };
}

// The message floor the server applies too: links, email addresses, UUIDs,
// digit groups and long digit runs go, and the text is bounded.
export function scrubMessage(value) {
  const scrubbed = Array.from(text(value), (character) => (character.charCodeAt(0) < 32 || character === "\u007f" ? " " : character)).join("")
    .replace(/[A-Za-z][A-Za-z0-9+.-]*:\/\/\S+/gu, "[url]")
    .replace(/[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\/\S*/gu, "[url]")
    .replace(/[^\s@]+@[^\s@]+/gu, "[email]")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu, "[id]")
    .replace(/[0-9][0-9 ().-]{5,}[0-9]/gu, "[number]")
    .replace(/[0-9]{4,}/gu, "[number]")
    .trim()
    .slice(0, 160);
  return scrubbed || undefined;
}

// The report public.record_client_error accepts, or null when a required
// field would be refused.
export function buildErrorReport({ trail, platform, version, page, error, message, request, status, endpoint }) {
  if (!trail || !isRequestId(trail.session) || !PLATFORMS.has(platform) || !VERSION.test(text(version)) || !isPageId(page)) return null;
  const report = { session: trail.session, platform, version, page, error: errorClassOf(error), trail: trail.snapshot() };
  const scrubbed = scrubMessage(message ?? error?.message);
  if (scrubbed) report.message = scrubbed;
  if (isRequestId(request)) report.request = request;
  const code = wholeNumber(status, 599);
  if (code !== undefined) report.status = code;
  const name = label(endpoint, ENDPOINT);
  if (name) report.endpoint = name;
  return report;
}

const REPORTS_PER_MINUTE = 5;
const SAME_REPORT_MS = 10_000;

// Sends error reports only while `enabled()` says capture is on, at most five
// a minute, and one per error class, page and endpoint every ten seconds.
// A report that cannot be sent is dropped: troubleshooting never adds an
// error of its own to the page.
export function createErrorReporter({ trail, platform, version, enabled = () => false, send = null, now = () => Date.now() }) {
  let sent = [];
  const recent = new Map();
  return {
    trail,
    report(details = {}) {
      const page = details.page ?? trail.page;
      trail.add({ kind: details.kind ?? "error", page, error: errorClassOf(details.error), endpoint: details.endpoint, status: details.status, request: details.request, ms: details.ms });
      if (!enabled() || typeof send !== "function") return false;
      const at = now();
      const report = buildErrorReport({ trail, platform, version: typeof version === "function" ? version() : version, page, ...details });
      if (!report) return false;
      const key = `${report.error}|${report.page}|${report.endpoint ?? ""}`;
      sent = sent.filter((time) => at - time < 60_000);
      if (sent.length >= REPORTS_PER_MINUTE || at - (recent.get(key) ?? -Infinity) < SAME_REPORT_MS) return false;
      sent.push(at);
      recent.set(key, at);
      try {
        Promise.resolve(send(report)).catch(() => {}); // swallow-ok: a report that cannot be sent is dropped, never a second error
      } catch { // swallow-ok: a sender that throws synchronously drops the report the same way
        return false;
      }
      return true;
    },
  };
}

// An organization or chapter as a fact: its id, "none" once the reads have
// answered without one, or null while nothing is known yet.
export const knownOrganization = (id, answered) => id ?? (answered ? "none" : null);

// A person known to belong to no organization. While the read of their
// memberships has failed nobody knows, so this is false.
export const inNoOrganization = (data) => !data?.member?.organizationId && data?.membershipUnknown !== true;

// Which trail a login is on. `facts` are what else ends one (the organization,
// a confirmed restriction); null means not known yet: the first load, a token
// refresh, or the phone's session check on every return to the app. Only a
// known fact that changes starts a new trail, so the failure someone comes
// back to report is still on it.
export function nextTrailScope(held, login, facts) {
  if (held?.login !== login) return { login, facts, id: (held?.id ?? 0) + 1 };
  const known = facts.map((fact, index) => fact ?? held.facts[index] ?? null);
  if (known.every((fact, index) => fact === (held.facts[index] ?? null))) return held;
  const moved = known.some((fact, index) => held.facts[index] != null && fact !== held.facts[index]);
  return { login, facts: known, id: held.id + (moved ? 1 : 0) };
}

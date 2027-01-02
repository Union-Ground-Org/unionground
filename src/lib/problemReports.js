import { isPageId } from "./actionTrail.js";
import { isRequestId } from "./requestIds.js";
import { decideLegalPath, fetchLegalDeployment, legalReleaseContextFromFiles } from "./legalReleaseGate.js";

// These paths form one disclosure. A pending companion or missing stamp
// closes the whole form, including a manual retry of an earlier send.
export const PROBLEM_REPORT_PATHS = [
  ["troubleshooting-problem-reports", "collection"],
  ["troubleshooting-problem-report-steps", "collection"],
  ["troubleshooting-problem-report-support", "use"],
  ["troubleshooting-problem-report-processing", "sharing"],
  ["troubleshooting-problem-report-retention", "retention"],
];

const refused = (reason) => ({ recorded: false, reason });
const denied = (error) => error?.code === "42501" || error?.code === "PGRST301" || error?.code === "PGRST303" || error?.name === "WriterSessionChanged";

// Do not queue work. A timeout retires the continuation even if an SDK
// session read or a non-abortable transport resolves afterwards.
async function bounded(operation, work) {
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      operation.abort();
      resolve(refused(operation.dispatched ? "uncertain" : "offline"));
    }, 20000);
  });
  try {
    return await Promise.race([work(operation.signal), deadline]);
  } catch (error) {
    return refused(denied(error) ? "session" : operation.dispatched ? "uncertain" : "offline");
  } finally {
    clearTimeout(timer);
  }
}

function invoke(signal, start) {
  if (signal.aborted) throw new Error("Expired report operation");
  const call = start();
  return typeof call.abortSignal === "function" ? call.abortSignal(signal) : call;
}

async function prepare(port, signal) {
  const files = await port.files();
  const context = legalReleaseContextFromFiles(files);
  if (signal.aborted || !PROBLEM_REPORT_PATHS.every(([id, kind]) =>
    context.gatedPaths.some((entry) => entry.id === id && entry.kind === kind)
    && decideLegalPath(id, context).reason === "release-not-live")) return refused("off");
  const deployment = await fetchLegalDeployment(files, (url, init) => fetch(url, { ...init, signal }), port.origin);
  if (!deployment) return refused("offline");
  if (signal.aborted || !PROBLEM_REPORT_PATHS.every(([id]) => decideLegalPath(id, { ...context, deployment }).enabled)) return refused("off");
  const release = JSON.parse(files.stampText).release.contentSha256;
  const client = await port.client();
  const { data, error } = await invoke(signal, () => client.rpc("prepare_problem_report", { p_release: release }));
  if (error) return refused(denied(error) ? "session" : "offline");
  return isRequestId(data) ? { submissionKey: data, release } : refused("off");
}

// The writer already checks the user. Compare the actual checked session
// lineage before constructing a client pinned to that exact read. Token
// rotation within a login is allowed. No Auth identifier enters the payload.
export function reportClient(read, expected, lineageOf, capture) {
  return async () => {
    const session = await read();
    if (!expected || !session?.access_token || lineageOf(session.access_token) !== expected) {
      const error = new Error("Report session changed");
      error.name = "WriterSessionChanged";
      throw error;
    }
    return capture(session);
  };
}

export const PROBLEM_CATEGORIES = Object.freeze(["not-loading", "not-saving", "looks-wrong", "other"]);
export const PROBLEM_DESCRIPTION_MAX = 500;
const PROBLEM_CATEGORY_SET = new Set(PROBLEM_CATEGORIES);

// Use the displayed support id, not whichever page was last noted in
// the background. Rebuild the trail with no free-form labels or strings.
export function buildProblemReport({ trail, page, platform, version, category, description = "", includeSteps }) {
  if (!isPageId(page) || !["web", "ios", "android"].includes(platform)
    || !page.startsWith(platform === "web" ? "w." : "p.")
    || typeof version !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/u.test(version)
    || !PROBLEM_CATEGORY_SET.has(category) || typeof description !== "string" || description.length > PROBLEM_DESCRIPTION_MAX) return null;
  const report = { platform, version, page, category, includeSteps: includeSteps === true };
  const words = description.trim();
  if (words) report.description = words;
  if (report.includeSteps) {
    if (!isRequestId(trail?.session)) return null;
    report.session = trail.session;
    report.trail = trail.snapshot().map(({ kind, page, t, status, ms, request }) => ({ kind, page, t, status, ms, request }));
  }
  return report;
}

// One instance per page, login and organization: a page that keeps a started
// report connects the same instance again. Nothing is persisted. Re-probing can change availability but can never send a draft.
export function createProblemForm(port) {
  const empty = { open: false, category: "not-loading", description: "", includeSteps: true, reason: null, number: null };
  let state = { ...empty, available: false, busy: false };
  let probe;
  let sending;
  let retry;
  let interrupted;
  let active = false;
  const listeners = new Set();
  const update = (next) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const refresh = async () => {
    if (!active || sending) return;
    probe?.abort();
    const current = probe = new AbortController();
    const result = await bounded(current, (signal) => prepare(port, signal));
    if (current !== probe) return;
    const available = Boolean(result.submissionKey);
    update({ available, blocked: available ? null : result.reason });
  };
  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect() {
      active = true;
      if (interrupted) {
        const reason = interrupted;
        interrupted = null;
        update({ busy: false, reason });
      }
      return () => {
        active = false;
        probe?.abort();
        // Suspense can disconnect layout effects without discarding this
        // form. Retire the work, not its receipt key. A real departure or
        // scope change mounts a different form with no shared retry state.
        if (sending) {
          if (sending.dispatched) retry.uncertain = true;
          interrupted = retry?.uncertain ? "uncertain" : "interrupted";
          sending.abort();
        }
        probe = sending = null;
      };
    },
    refresh,
    open() { update({ open: true, number: null }); },
    cancel() {
      if (sending) return;
      retry = null;
      update(empty);
    },
    change(next) {
      if (sending || Object.entries(next).every(([key, value]) => state[key] === value)) return;
      // An edit (especially opting out) destroys the frozen request.
      retry = null;
      update({ ...next, reason: null });
    },
    async send(input) {
      if (!active || sending || !state.open) return;
      probe?.abort();
      probe = null;
      // Frozen before the organization was known. The server compares it before
      // it looks for the receipt key, so that request can only be refused now,
      // even one left in doubt: the next send is a new request.
      if (retry && retry.report.expectedOrganization !== port.organization) retry = null;
      const draft = retry?.report ?? buildProblemReport({ ...input, category: state.category, description: state.description, includeSteps: state.includeSteps });
      if (!draft) {
        update({ reason: state.includeSteps && !isRequestId(input.trail.session) ? "diagnostics" : "invalid" });
        return;
      }
      const current = sending = new AbortController();
      update({ busy: true, reason: retry?.uncertain ? "uncertain" : null, blocked: null });
      const result = await bounded(current, async (signal) => {
        const ready = await prepare(port, signal);
        if (!ready.submissionKey) return ready;
        if (retry && retry.report.release !== ready.release) return refused("off");
        if (signal.aborted) return refused("offline");
        const client = await port.client();
        if (signal.aborted || sending !== current) return refused("offline");
        // A failed retry cannot tell us whether an earlier attempt arrived.
        // Keep that fact with the frozen request, outside the RPC payload.
        retry ??= {
          report: { ...draft, expectedOrganization: port.organization, submissionKey: ready.submissionKey, release: ready.release },
          uncertain: false,
        };
        current.dispatched = true;
        const { data, error } = await invoke(signal, () => client.rpc("submit_problem_report", { p_report: retry.report }));
        if (denied(error)) return refused("session");
        if (!error && data?.recorded === true && typeof data.number === "string" && /^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/u.test(data.number)) {
          return { recorded: true, number: data.number };
        }
        if (!error && data?.recorded === false && ["limited", "off", "invalid", "scope", "organization", "unavailable"].includes(data.reason)) return refused(data.reason);
        return refused("uncertain");
      });
      if (sending !== current) return;
      sending = null;
      if (result.recorded) {
        retry = null;
        update({ ...empty, number: result.number, busy: false, available: true, blocked: null });
      } else {
        if (result.reason === "uncertain") retry.uncertain = true;
        update({
          busy: false,
          reason: retry?.uncertain ? "uncertain" : result.reason,
          blocked: retry?.uncertain && result.reason !== "uncertain" ? result.reason : null,
        });
      }
    },
  };
}

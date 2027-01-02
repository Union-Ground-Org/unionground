// @vitest-environment jsdom
// REQ-UG-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
// (#12625, part 4b): the web app's trail and error reports.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  trackedRequestFetch, installApiRequestIds, installTroubleshootingCapture, notePage, noteRequestResult, resetTroubleshootingCaptureForTests,
  bindTroubleshootingLogin, setTroubleshootingCapture, troubleshootingTrail,
} from "../src/lib/troubleshootingCapture.js";
import { REQUEST_ID_HEADER, isRequestId, requestIdFetch } from "../src/lib/requestIds.js";
import { createSessionGuard } from "../src/lib/sessionGuard.js";
import { createSessionBoundWriter } from "../src/lib/sessionBoundWriter.js";
import { sessionIDFromAccessToken } from "../src/lib/exactSessionStorage.js";
import { guardedFetch } from "../src/lib/transportGuard.js";
import { readSoftRpcWithRetry } from "../src/lib/chapterStandingRead.js";

const REQUEST = "9d8e7f60-2222-4bcd-9eaf-ba9876543210";

function session(id = "first", lineage = crypto.randomUUID()) {
  return { user: { id }, access_token: `fixture.${btoa(JSON.stringify({ session_id: lineage }))}.${crypto.randomUUID()}` };
}

// Exercise the real composing writer, including the interval between Auth
// publishing a new login and React committing the corresponding layout.
function logins() {
  const guard = createSessionGuard();
  let current;
  const getSession = vi.fn(async () => ({ data: { session: current } }));
  const sent = vi.fn();
  const capture = vi.fn((checked) => ({
    rpc: (name, { p_report }) => ({
      abortSignal: (signal) => guardedFetch(() => sent(checked, name, p_report))("fixture", { signal }),
    }),
  }));
  const publish = (next, newSignIn = false) => {
    current = next;
    guard.beginSession(next?.user.id ?? null, { newSignIn });
  };
  const mount = (readCurrent = () => current) => {
    const writer = createSessionBoundWriter({ session: current, sharedClient: { auth: { getSession } } });
    const operation = { ...guard.captureOperation(), sessionLineage: sessionIDFromAccessToken(current.access_token) };
    return bindTroubleshootingLogin({ operation, current: readCurrent, writer, capture });
  };
  publish(session());
  return { publish, mount, getSession, sent, capture, current: () => current };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

it.each(["init", "Request", "in flight"])("distinguishes pre-cancellation from an actual dispatch: %s", async phase => {
  const app = logins();
  app.mount();
  setTroubleshootingCapture(true);
  notePage("w.home");
  const controller = new AbortController();
  const failure = new DOMException("cancelled", "AbortError");
  const transport = vi.fn(async () => { throw failure; });
  const url = "https://example.invalid/rest/v1/rpc/list";
  if (phase !== "in flight") controller.abort();
  const send = trackedRequestFetch(transport);
  const result = phase === "Request" ? send(new Request(url, { signal: controller.signal })) : send(url, { signal: controller.signal });
  controller.abort();
  await expect(result).rejects.toBe(failure);
  await settle();
  expect(transport).toHaveBeenCalledTimes(1);
  const expected = phase === "in flight" ? 1 : 0;
  expect(troubleshootingTrail.snapshot().filter(step => step.kind === "request-failed")).toHaveLength(expected);
  expect(app.sent).toHaveBeenCalledTimes(expected);
});

it.each(["pinned", "fresh"])("matches the two actual %s attempts and deduplicates the report", async kind => {
  const app = logins();
  app.mount();
  setTroubleshootingCapture(true);
  notePage("w.cases");
  const transport = vi.fn().mockResolvedValueOnce({ status: 503, error: {} }).mockResolvedValueOnce({ status: 502, error: {} });
  const send = trackedRequestFetch(transport);
  const headers = kind === "pinned" ? { [REQUEST_ID_HEADER]: REQUEST } : {};
  await readSoftRpcWithRetry(() => send("/rest/v1/rpc/load_cases", { headers }), { wait: async () => {} });
  await settle();
  const ids = transport.mock.calls.map(([, init]) => new Headers(init.headers).get(REQUEST_ID_HEADER));
  expect(ids).toHaveLength(2);
  if (kind === "pinned") expect(ids).toEqual([REQUEST, REQUEST]);
  else expect(ids[0]).not.toBe(ids[1]);
  expect(troubleshootingTrail.snapshot().filter(step => step.kind === "request-failed").map(step => step.request)).toEqual(ids);
  expect(app.sent).toHaveBeenCalledTimes(1);
  expect(app.sent.mock.calls[0][2]).toMatchObject({ request: ids[0], status: 503 });
});

it.each(["api", "supabase"])("owns delayed %s results by the initiating page, even across a token refresh", async kind => {
  const app = logins();
  app.mount();
  setTroubleshootingCapture(true);
  const pending = Promise.withResolvers();
  const win = { location: new URL("https://app.invalid/"), fetch: () => pending.promise };
  if (kind === "api") installApiRequestIds(win);
  const send = kind === "api" ? win.fetch : trackedRequestFetch(win.fetch);
  notePage("w.cases");
  const uuid = troubleshootingTrail.session;
  const response = send(kind === "api" ? "/api/support" : "/rest/v1/rpc/load_cases");
  const refreshed = session("first", sessionIDFromAccessToken(app.current().access_token));
  app.publish(refreshed);
  notePage("w.home");
  pending.resolve({ status: 503 });
  await response;
  await settle();
  expect(troubleshootingTrail.snapshot().at(-1)).toMatchObject({ page: "w.cases", status: 503 });
  expect(troubleshootingTrail.page).toBe("w.home");
  expect(app.sent).toHaveBeenCalledWith(refreshed, "record_client_error", expect.objectContaining({ session: uuid, page: "w.cases" }));
  expect(JSON.stringify(app.sent.mock.calls[0][2])).not.toContain(refreshed.access_token);
  expect(JSON.stringify(app.sent.mock.calls[0][2])).not.toContain(sessionIDFromAccessToken(refreshed.access_token));
  app.publish(session("first", sessionIDFromAccessToken(refreshed.access_token)));
  notePage("w.cases");
  await send(kind === "api" ? "/api/support" : "/rest/v1/rpc/load_cases");
  await settle();
  expect(app.sent).toHaveBeenCalledTimes(1);
  expect(troubleshootingTrail.snapshot().filter(step => step.status === 503)).toHaveLength(2);
});

it.each(["user", "login"])("resets history and deduplication for a different %s", async change => {
  const app = logins();
  const leave = app.mount();
  setTroubleshootingCapture(true);
  const request = trackedRequestFetch(async () => ({ status: 503 }));
  notePage("w.cases");
  const uuid = troubleshootingTrail.session;
  await request("/api/repeated");
  await settle();
  expect(app.sent).toHaveBeenCalledTimes(1);
  leave();
  app.publish(session(change === "user" ? "second" : "first"), true);
  app.mount();
  expect(troubleshootingTrail.session).not.toBe(uuid);
  expect(troubleshootingTrail.snapshot()).toEqual([]);
  expect(troubleshootingTrail.page).toBeNull();
  notePage("w.cases");
  await request("/api/repeated");
  await settle();
  expect(app.sent).toHaveBeenCalledTimes(2);
  expect(app.sent.mock.calls[1][0]).toEqual(app.current());
});

it.each(["signed out", "same user", "new generation"])("discards stale results before the next layout: %s", async change => {
  const app = logins();
  const leave = app.mount();
  setTroubleshootingCapture(true);
  notePage("w.cases");
  const pending = Promise.withResolvers();
  const failure = Promise.withResolvers();
  const result = trackedRequestFetch(() => pending.promise)("/api/earlier");
  const rejected = trackedRequestFetch(() => failure.promise)("/rest/v1/rpc/earlier");
  const before = troubleshootingTrail.snapshot();
  if (change === "signed out") app.publish(null);
  if (change === "same user") app.publish(session()); // lineage changes before the guard advances
  if (change === "new generation") app.publish(app.current(), true);
  pending.resolve({ status: 503 });
  failure.reject(new TypeError("offline"));
  await expect(result).resolves.toEqual({ status: 503 });
  await expect(rejected).rejects.toThrow("offline");
  expect(troubleshootingTrail.snapshot()).toEqual(before);
  expect(app.getSession).not.toHaveBeenCalled();
  leave();
  expect(troubleshootingTrail.page).toBeNull();
  expect(troubleshootingTrail.snapshot()).toEqual([]);
});

it.each(["writer", "lineage", "transport", "off"])("rechecks the original login after waiting for %s", async phase => {
  const app = logins();
  app.mount();
  setTroubleshootingCapture(true);
  notePage("w.messages");
  const wait = Promise.withResolvers();
  const first = app.current();
  if (phase === "transport") {
    app.capture.mockReturnValueOnce({
      rpc: () => ({
        abortSignal: async signal => {
          await wait.promise;
          return guardedFetch(app.sent)("fixture", { signal });
        },
      }),
    });
  } else app.getSession.mockReturnValueOnce(wait.promise);
  noteRequestResult({ id: REQUEST, url: "/api/list", status: 503 });
  await settle();
  if (phase === "off") setTroubleshootingCapture(false);
  else if (phase !== "lineage") app.publish(session(), true);
  wait.resolve({ data: { session: phase === "lineage" ? session() : first } });
  await settle();
  expect(app.capture).toHaveBeenCalledTimes(phase === "transport" ? 1 : 0);
  expect(app.sent).not.toHaveBeenCalled();
});

it("keeps the original transport result if login proof fails at dispatch", async () => {
  const app = logins();
  app.mount(vi.fn(app.current).mockImplementationOnce(() => { throw new Error("unavailable"); }));
  setTroubleshootingCapture(true);
  notePage("w.cases");
  const response = Promise.resolve({ status: 503 });
  const transport = vi.fn(() => response);
  expect(trackedRequestFetch(transport)("/api/list")).toBe(response);
  await settle();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(troubleshootingTrail.snapshot().map(step => step.kind)).toEqual(["screen"]);
  expect(app.getSession).not.toHaveBeenCalled();
});

it("never loans a later page or login to a request without an initiating page", async () => {
  const app = logins();
  const leave = app.mount();
  const pending = Promise.withResolvers();
  const result = trackedRequestFetch(() => pending.promise)("/api/early");
  notePage("w.home");
  pending.resolve({ status: 404 });
  await result;
  expect(troubleshootingTrail.snapshot().map(step => step.kind)).toEqual(["screen"]);
  const sessionId = troubleshootingTrail.session;
  leave();
  const signedOut = trackedRequestFetch(async () => ({ status: 401 }));
  await signedOut("/api/auth");
  app.publish(session(), true);
  app.mount();
  notePage("w.cases");
  expect(troubleshootingTrail.session).not.toBe(sessionId);
  expect(troubleshootingTrail.snapshot().map(step => step.page)).toEqual(["w.cases"]);
});

afterEach(() => {
  resetTroubleshootingCaptureForTests();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("web action trail", () => {
  it("notes presses by their data-ug-action label only, form sends without values, and uncaught errors", () => {
    installTroubleshootingCapture(window);
    notePage("w.messages");
    document.body.innerHTML = `
      <div data-ug-action="send-message"><button type="button"><span>Send to Jane Doe</span></button></div>
      <button type="button" id="plain">Delete case 1234567</button>
      <form data-ug-action="new-message"><input name="body" value="Dear steward, my supervisor said"><button type="submit">Send</button></form>`;
    document.querySelector("span").click();
    document.querySelector("#plain").click();
    document.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    window.dispatchEvent(new ErrorEvent("error", { error: new TypeError("boom for person@example.org") }));
    const steps = troubleshootingTrail.snapshot();
    expect(steps.slice(-5).map(({ t: _t, ...step }) => step)).toEqual([
      { kind: "screen", page: "w.messages" },
      { kind: "press", page: "w.messages", control: "send-message" },
      { kind: "press", page: "w.messages" },
      { kind: "submit", page: "w.messages", control: "new-message" },
      { kind: "error", page: "w.messages", error: "TypeError" },
    ]);
    expect(JSON.stringify(steps)).not.toMatch(/Jane Doe|1234567|Dear steward|person@example/u);
  });

  it("reports a failed request only while capture is on and a signed-in sender is set", async () => {
    const app = logins();
    const leave = app.mount();
    notePage("w.cases");
    noteRequestResult({ id: REQUEST, url: "https://x.supabase.co/rest/v1/rpc/load_cases", status: 503, ms: 900 });
    expect(app.getSession).not.toHaveBeenCalled();
    expect(troubleshootingTrail.snapshot().at(-1)).toMatchObject({ kind: "request-failed", endpoint: "rpc/load_cases", status: 503, request: REQUEST });
    setTroubleshootingCapture(true);
    leave();
    notePage("w.cases");
    noteRequestResult({ id: REQUEST, url: "https://x.supabase.co/rest/v1/rpc/load_cases", status: 502, ms: 900 });
    expect(app.getSession).not.toHaveBeenCalled();
    app.mount();
    notePage("w.cases");
    noteRequestResult({ id: REQUEST, url: "https://x.supabase.co/rest/v1/rpc/load_cases_again", status: 500, ms: 900 });
    await settle();
    expect(app.sent).toHaveBeenCalledTimes(1);
    expect(app.sent.mock.calls[0][2]).toMatchObject({ platform: "web", page: "w.cases", error: "HttpError", request: REQUEST, status: 500, endpoint: "rpc/load_cases_again" });
  });

  it("never reports a failure of the report function itself", () => {
    setTroubleshootingCapture(true);
    const app = logins();
    app.mount();
    notePage("w.home");
    noteRequestResult({ id: REQUEST, url: "https://x.supabase.co/rest/v1/rpc/record_client_error", status: 503, ms: 20 });
    noteRequestResult({ id: REQUEST, url: "https://x.supabase.co/rest/v1/rpc/record_client_error", error: new TypeError("network"), ms: 20 });
    expect(app.getSession).not.toHaveBeenCalled();
  });

  it("only notes an ordinary refusal (4xx) and never reports it", () => {
    setTroubleshootingCapture(true);
    const app = logins();
    app.mount();
    notePage("w.home");
    noteRequestResult({ id: REQUEST, url: "https://x.supabase.co/auth/v1/token", status: 401, ms: 20 });
    expect(app.getSession).not.toHaveBeenCalled();
    expect(troubleshootingTrail.snapshot().at(-1)).toMatchObject({ kind: "request-failed", endpoint: "auth/token", status: 401 });
  });
});

describe("request ids on the web's own API calls", () => {
  it("adds an id to same-origin /api calls only and notes their results", async () => {
    const calls = [];
    const win = { location: new URL("https://unionground.org/m/home"), fetch: vi.fn(async (input, init) => { calls.push([input, init]); return new Response("{}", { status: 503 }); }) };
    expect(installApiRequestIds(win)).toBe(true);
    expect(installApiRequestIds(win)).toBe(false);
    notePage("w.home");
    await win.fetch("/api/accept-invitation", { method: "POST", headers: { "content-type": "application/json" } });
    await win.fetch("https://x.supabase.co/rest/v1/t", { headers: { apikey: "k" } });
    await win.fetch("https://elsewhere.example/api/x");
    expect(isRequestId(calls[0][1].headers[REQUEST_ID_HEADER])).toBe(true);
    expect(calls[0][1].headers["content-type"]).toBe("application/json");
    expect(calls[1][1]).toEqual({ headers: { apikey: "k" } });
    expect(calls[2][1]).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(troubleshootingTrail.snapshot().some((step) => step.endpoint === "api/accept-invitation" && step.status === 503)).toBe(true);
  });

  it("tells a listener each call's id, status and duration without changing the call", async () => {
    const seen = [];
    const ok = requestIdFetch(async () => new Response("{}", { status: 201 }), { onResult: (result) => seen.push(result) });
    const response = await ok("https://x.supabase.co/rest/v1/rpc/a");
    expect(response.status).toBe(201);
    const failing = requestIdFetch(async () => { throw new TypeError("network"); }, { onResult: () => { throw new Error("listener"); } });
    await expect(failing("https://x.supabase.co/rest/v1/rpc/b")).rejects.toThrow("network");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: "https://x.supabase.co/rest/v1/rpc/a", status: 201 });
    expect(isRequestId(seen[0].id)).toBe(true);
    expect(seen[0].ms).toBeGreaterThanOrEqual(0);
  });
});

it.each(["api", "supabase"])("drops a delayed %s failure after the trail owner changes", async (kind) => {
  const pending = Promise.withResolvers();
  const win = { location: new URL("https://app.invalid/m"), fetch: () => pending.promise };
  const app = logins();
  const leave = app.mount();
  setTroubleshootingCapture(true);
  notePage("w.cases");
  if (kind === "api") installApiRequestIds(win);
  const result = kind === "api" ? win.fetch("/api/support") : trackedRequestFetch(win.fetch)("/rest/v1/rpc/cases");
  leave();
  app.publish(session("second"));
  app.mount();
  notePage("w.home");
  pending.resolve(new Response("{}", { status: 503 }));
  await result;
  expect(app.getSession).not.toHaveBeenCalled();
  expect(troubleshootingTrail.snapshot()).toEqual([{ kind: "screen", page: "w.home", t: 0 }]);
});

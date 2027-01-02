// REQ-UNIONGROUND-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
// (#12625, part 4b): the shared action trail and error report.
import { describe, expect, it, vi } from "vitest";
import {
  TRAIL_MAX_AGE_MS, buildErrorReport, cleanTrailEntry, createActionTrail, createErrorReporter, endpointName,
  errorClassOf, isPageId, knownOrganization, nextTrailScope, scrubMessage,
} from "../src/lib/actionTrail.js";

const SESSION = "0f3c2a4e-1111-4abc-8def-0123456789ab";
const REQUEST = "9d8e7f60-2222-4bcd-9eaf-ba9876543210";
const clock = (start = 1_000_000) => {
  let time = start;
  return { now: () => time, advance: (ms) => { time += ms; } };
};

describe("trail entries", () => {
  it("keeps only known kinds, page ids and labels, and never a value, a name or a number", () => {
    expect(cleanTrailEntry({ kind: "submit", page: "w.messages", control: "send-message", value: "Dear steward", text: "secret" }, 3))
      .toEqual({ kind: "submit", page: "w.messages", t: 3, control: "send-message" });
    expect(cleanTrailEntry({ kind: "press", page: "w.messages", control: "Send to Jane Doe" }, 1)).toEqual({ kind: "press", page: "w.messages", t: 1 });
    expect(cleanTrailEntry({ kind: "press", page: "w.messages", control: "member-5035550123" }, 1)).toEqual({ kind: "press", page: "w.messages", t: 1 });
    expect(cleanTrailEntry({ kind: "typed", page: "w.messages" }, 1)).toBeNull();
    expect(cleanTrailEntry({ kind: "screen", page: "/m/cases/123" }, 1)).toBeNull();
    expect(cleanTrailEntry({ kind: "screen", page: "w.case-12345" }, 1)).toBeNull();
    expect(cleanTrailEntry({ kind: "request-failed", page: "p.cases", endpoint: "rpc/load_cases", status: 503, ms: 812, request: REQUEST, error: "HttpError" }, 4))
      .toEqual({ kind: "request-failed", page: "p.cases", t: 4, endpoint: "rpc/load_cases", status: 503, ms: 812, request: REQUEST, error: "HttpError" });
  });

  it("names an endpoint without its query, ids or file path", () => {
    expect(endpointName("https://x.supabase.co/rest/v1/rpc/send_member_message?select=*")).toBe("rpc/send_member_message");
    expect(endpointName("https://x.supabase.co/rest/v1/member_cases?id=eq.5")).toBe("rest/member_cases");
    expect(endpointName("https://x.supabase.co/auth/v1/token?grant_type=refresh_token")).toBe("auth/token");
    expect(endpointName("https://x.supabase.co/storage/v1/object/private/case-files/abc/report.pdf")).toBe("storage/object");
    expect(endpointName("/api/accept-invitation?token=secret")).toBe("api/accept-invitation");
    expect(endpointName("https://example.org/somewhere")).toBeUndefined();
    expect(endpointName("::not a url::")).toBeUndefined();
  });

  it("checks page ids and error classes the way the server does", () => {
    expect(isPageId("w.admin-job-health")).toBe(true);
    expect(isPageId("p.public.chapter-page")).toBe(true);
    expect(isPageId("w.Messages")).toBe(false);
    expect(errorClassOf(new TypeError("x"))).toBe("TypeError");
    expect(errorClassOf({ name: "Error: with spaces" })).toBe("Error");
    expect(errorClassOf(null)).toBe("Error");
  });
});

describe("the trail itself", () => {
  it("keeps the last 30 steps and the last ten minutes, oldest first", () => {
    const { now, advance } = clock();
    const trail = createActionTrail({ now, randomUUID: () => SESSION });
    expect(trail.session).toBe(SESSION);
    trail.notePage("w.home");
    for (let i = 0; i < 40; i += 1) { advance(1000); trail.add({ kind: "press" }); }
    const steps = trail.snapshot();
    expect(steps).toHaveLength(30);
    expect(steps.at(-1)).toEqual({ kind: "press", page: "w.home", t: 40 });
    advance(TRAIL_MAX_AGE_MS + 1);
    trail.add({ kind: "press" });
    expect(trail.snapshot()).toHaveLength(1);
  });

  // #12660: the phone has no globalThis.crypto; building a trail must
  // never throw, and without a session id no report is built.
  it("builds without a random source, keeps steps, and builds no report without a session id", () => {
    const trail = createActionTrail({ randomUUID: () => { throw new TypeError("no random source for a request id"); } });
    trail.notePage("p.cases");
    trail.add({ kind: "press" });
    expect(trail.session).toBeNull();
    expect(trail.snapshot()).toHaveLength(2);
    expect(buildErrorReport({ trail, platform: "ios", version: "0.1.4", page: "p.cases", error: new TypeError("x") })).toBeNull();
  });

  it("adds a screen step only when the page changes, and ignores an invalid page id", () => {
    const trail = createActionTrail({ randomUUID: () => SESSION });
    trail.notePage("w.home");
    trail.notePage("w.home");
    trail.notePage("/m/cases/9");
    trail.notePage("w.messages");
    expect(trail.snapshot().map((step) => step.page)).toEqual(["w.home", "w.messages"]);
    expect(trail.page).toBe("w.messages");
  });
});

describe("the message floor", () => {
  it("removes links, addresses, ids and numbers and bounds the text", () => {
    const message = scrubMessage(`Failed for person@example.org ${SESSION} call (503) 555-0199 or 1234567 at https://unionground.org/m/cases/9 and unionground.org/m/people/ada ${"x".repeat(300)}`);
    expect(message).not.toMatch(/person@example|503|555|1234567|unionground\.org|m\/people/u);
    expect(message).not.toContain(SESSION);
    expect(message.length).toBeLessThanOrEqual(160);
    expect(scrubMessage("")).toBeUndefined();
  });
});

describe("error reports", () => {
  const trailWith = () => {
    const trail = createActionTrail({ randomUUID: () => SESSION });
    trail.notePage("w.messages");
    return trail;
  };

  it("builds the report record_client_error accepts, and nothing when a field would be refused", () => {
    const trail = trailWith();
    const report = buildErrorReport({ trail, platform: "web", version: "7045e6c7889", page: "w.messages", error: new TypeError("x of person@example.org"), request: REQUEST, status: 503, endpoint: "rpc/send_member_message" });
    expect(report).toMatchObject({ session: SESSION, platform: "web", version: "7045e6c7889", page: "w.messages", error: "TypeError", request: REQUEST, status: 503, endpoint: "rpc/send_member_message" });
    expect(report.message).toBe("x of [email]");
    expect(report.trail).toEqual([{ kind: "screen", page: "w.messages", t: 0 }]);
    expect(buildErrorReport({ trail, platform: "desktop", version: "v", page: "w.messages" })).toBeNull();
    expect(buildErrorReport({ trail, platform: "web", version: "", page: "w.messages" })).toBeNull();
    expect(buildErrorReport({ trail, platform: "web", version: "v", page: "/m/messages" })).toBeNull();
  });

  it("notes the error on the trail but sends nothing while capture is off", () => {
    const send = vi.fn();
    const reporter = createErrorReporter({ trail: trailWith(), platform: "web", version: "v1", send });
    expect(reporter.report({ error: new TypeError("x") })).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(reporter.trail.snapshot().at(-1)).toMatchObject({ kind: "error", error: "TypeError" });
  });

  it("sends at most five reports a minute and one per error, page and endpoint every ten seconds", () => {
    const { now, advance } = clock();
    const send = vi.fn();
    const reporter = createErrorReporter({ trail: trailWith(), platform: "web", version: "v1", enabled: () => true, send, now });
    expect(reporter.report({ error: new TypeError("a") })).toBe(true);
    expect(reporter.report({ error: new TypeError("a") })).toBe(false);
    for (const name of ["RangeError", "SyntaxError", "URIError", "EvalError", "AggregateError"]) reporter.report({ error: { name } });
    expect(send).toHaveBeenCalledTimes(5);
    advance(60_000);
    expect(reporter.report({ error: new TypeError("a") })).toBe(true);
  });

  it("never throws when the sender fails", async () => {
    const reporter = createErrorReporter({ trail: trailWith(), platform: "web", version: "v1", enabled: () => true, send: () => { throw new Error("down"); } });
    expect(reporter.report({ error: new TypeError("a") })).toBe(false);
    const rejecting = createErrorReporter({ trail: trailWith(), platform: "web", version: "v1", enabled: () => true, send: () => Promise.reject(new Error("down")) });
    expect(rejecting.report({ error: new TypeError("a") })).toBe(true);
    await Promise.resolve();
  });
});

describe("trail scope", () => {
  it("keeps one trail while a load, a token refresh or a session check has no answer yet", () => {
    const loading = nextTrailScope(null, "login-a", [null, null]);
    const loaded = nextTrailScope(loading, "login-a", ["org-1", false]);
    expect(loaded.id).toBe(loading.id);
    const checking = nextTrailScope(loaded, "login-a", [null, null]);
    expect(checking).toBe(loaded);
    expect(nextTrailScope(checking, "login-a", ["org-1", false])).toBe(loaded);
  });

  it("starts a new trail when the organization is known to have ended (#15558)", () => {
    const first = nextTrailScope(null, "login-a", [knownOrganization("org-1", true), false]);
    expect(nextTrailScope(first, "login-a", [knownOrganization(null, false), null])).toBe(first);
    expect(nextTrailScope(first, "login-a", [knownOrganization(null, true), false]).id).toBeGreaterThan(first.id);
  });

  it("starts a new trail for another login, another organization or a confirmed restriction", () => {
    const first = nextTrailScope(null, "login-a", ["org-1", false]);
    const checking = nextTrailScope(first, "login-a", [null, null]);
    const ids = [
      nextTrailScope(checking, "login-a", ["org-2", false]).id,
      nextTrailScope(checking, "login-a", ["org-1", true]).id,
      nextTrailScope(checking, "login-b", [null, null]).id,
    ];
    for (const id of ids) expect(id).toBeGreaterThan(first.id);
  });
});

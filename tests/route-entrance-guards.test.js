// @vitest-environment node
//
// The door of every server route, asked at the route itself: which methods it
// takes, whether it wants a signed-in person or the scheduler's secret, whether
// it is closed on the demo site, and what it says without its server key. A
// refusal at the door never reaches the network. A new file in api/ needs a
// line here, and a door that disappears fails its own line: before December 24,
// 2026 eighteen of these checks could be removed with every test green.
import { readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHARED_DEMO_PRACTICE_ONLY_HINT, supabaseRpc, validateMutationOrigin } from "../api/_lib/http.js";

// This edition ships no approved site or backend, so the suite uses fictional ones, a demo site among them.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());
vi.mock("../src/lib/sampleBackend.js", async (importOriginal) =>
  (await import("./helpers/b00-pinned-sample-backend.js")).pinnedSampleBackendModule(await importOriginal()));
vi.mock("../src/lib/publicContact.js", async () => ({ ...(await import("./helpers/fictional-provider.js")).publicContactModule(), PUBLIC_POSTAL_ADDRESS: "100 Fixture Street, Testville" }));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "psgfictionalproject"));

const LONG = "k".repeat(40);
const ENV = {
  VITE_SUPABASE_URL: "https://psgfictionalproject.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "publishable", SUPABASE_SERVICE_ROLE_KEY: "service",
  SAMPLE_SUPABASE_URL: "https://psgfictionalsample.supabase.co", SAMPLE_SUPABASE_PUBLISHABLE_KEY: "sample-publishable", SAMPLE_SUPABASE_SERVICE_ROLE_KEY: "sample-service",
  // Everything else the doors ask for, so that a missing server key is the only thing missing in its case.
  PUBLIC_SITE_APP_ORIGIN: "https://app.unionground.test", INVITATION_APP_ORIGIN: "https://app.unionground.test", INVITATION_RATE_LIMIT_SECRET: LONG, PUBLIC_INTEREST_RATE_LIMIT_SECRET: LONG,
  PUBLIC_EVENT_RSVP_RATE_LIMIT_SECRET: LONG, ORGANIZATION_CLAIM_RATE_LIMIT_SECRET: LONG, GOOGLE_DRIVE_CLIENT_ID: "id", GOOGLE_DRIVE_CLIENT_SECRET: LONG, GOOGLE_DRIVE_REDIRECT_URI: "https://app.unionground.test/api/google-drive",
  ENGAGEMENT_EMAIL_WEBHOOK_URL: "https://app.unionground.test/x", ENGAGEMENT_EMAIL_WEBHOOK_TOKEN: LONG,
  CRON_SECRET: "cron-test-secret-xxxxxxxxxxxxxxxxxxxxxxxx", RESEND_API_KEY: "mail", NOTIFY_FROM_ADDRESS: "a@example.invalid", VERCEL_ENV: "",
};
const post = ["POST"], get = ["GET"], both = ["GET", "POST"];

// person: a call without a token gets 401.  clock: GET wants the scheduler's secret.
// unset: the answer with no scheduler's secret set, when that is not 503 (401: shut all the same).
// demo: the answer on the demo site when the route is closed there.
// key: the answer without the server key (false: the route looks further first, or gives the same answer for other missing set-up).
// The merge queue picks this file for a changed route by the name in its line, so the short one is written out: api/scim.js.
// door: the answer to a method it does not take, when that is not 405 (403: it takes calls of servers only and refuses the browser first).
// open: takes a call whose Origin is another site (no cookie, no session: a public form or a machine).
const ROUTES = {
  "accept-invitation.js": { takes: post, demo: 404, key: 503, open: true },
  "account-deletion-reconcile.js": { takes: get, clock: true, key: false },
  "account-lifecycle.js": { takes: post, person: true, key: 503 },
  "account-mail-events.js": { takes: post, key: false, open: true },
  "admin-invitations.js": { takes: post, person: true, demo: 404, key: false },
  "admin-mfa-reset.js": { takes: post, person: true, key: 503 },
  "admin-password-reissue.js": { takes: post, person: true, demo: 404, key: 503 },
  "admin-signin-recovery.js": { takes: post, person: true, key: 503 },
  "app-feedback.js": { takes: post, key: false },
  "auth-password-signin.js": { takes: post, key: 503, open: true },
  "calendar-oauth.js": { takes: both, person: true, key: 503 },
  "calendar-sync.js": { takes: both, clock: true, person: true, key: 503 },
  "calendar.js": { takes: get, key: 503 },
  "chapter-lifecycle-verification.js": { takes: post, person: true, key: 503 },
  // Only this edition has the two connect routes. The first asks for a JSON body before it looks at the
  // site, and its set-up answers 503 to anybody; tests/connect-api.test.js asks it about other sites.
  "connect.js": { takes: post, key: false, open: true },
  "connect-purge.js": { takes: get, clock: true, key: false },
  "constant-contact-oauth.js": { takes: both, person: true, key: 503 },
  "constant-contact-sync.js": { takes: both, key: 503 },
  "customer-api.js": { takes: ["GET", "HEAD"], person: true, key: 503 },
  "demo-session.js": { takes: post, key: false, open: true },
  "email-unsubscribe.js": { takes: both, demo: 404, key: false, open: true },
  "engagement-delivery.js": { takes: get, clock: true, key: 503 },
  "engagement-email-bridge.js": { takes: post, door: 403, key: false },
  "form-filing.js": { takes: get, person: true, key: 503 },
  "google-activations.js": { takes: both, clock: true, person: true, key: 503 },
  "google-drive.js": { takes: both, key: 503 },
  "guide.js": { takes: post, person: true, key: 503 },
  "health.js": { takes: ["GET", "HEAD"], key: false },
  "intake-review.js": { takes: post, person: true, demo: 404, key: 503 },
  "intake-topic-send-dispatch.js": { takes: get, clock: true, key: 503 },
  "intake-topic-send.js": { takes: post, person: true, demo: 404, key: 503 },
  "integration-webhooks-dispatch.js": { takes: both, clock: true, person: true, key: 503 },
  "integration-webhooks.js": { takes: post, person: true, key: 503 },
  "invitation-preview.js": { takes: post, demo: 404, key: 503, open: true },
  "invite-request.js": { takes: post, demo: 404, key: false, open: true },
  "knowledge-ingest.js": { takes: post, person: true, key: 503 },
  "legal-pack.js": { takes: get, key: false },
  "mfa-recovery.js": { takes: post, person: true, key: 503 },
  "notifications-dispatch.js": { takes: both, clock: true, person: true, key: 503 },
  // Both read the sign-up switch first: held means this address does not exist, for any method.
  "open-signup-confirm.js": { takes: post, door: 404, demo: 404, key: 404, looks: true },
  "open-signup.js": { takes: both, door: 404, demo: 404, key: 404, looks: true },
  "organization-exports.js": { takes: get, clock: true, key: 503 },
  "password-reset.js": { takes: post, demo: 404, key: 503 },
  "platform-announcements-dispatch.js": { takes: both, clock: true, person: true, key: 503 },
  "private-files.js": { takes: post, person: true, key: false },
  "private-upload-currency-canary.js": { takes: get, clock: true, key: false },
  "private-upload-signature-observer.js": { takes: get, clock: true, unset: 401, key: false },
  "profile-photo.js": { takes: post, person: true, key: false },
  "public-interest-stop-confirm.js": { takes: post, demo: 404, key: 503, open: true },
  "public-interest-stop.js": { takes: post, demo: 404, key: 503, open: true },
  "public-interest-unsubscribe.js": { takes: both, demo: 404, key: false, open: true },
  "public-interest.js": { takes: post, demo: 404, key: 503, open: true },
  "public-sections.js": { takes: get, key: false },
  "release-calendar.js": { takes: post, person: true, demo: 404, key: false },
  "runtime-config.js": { takes: ["GET", "HEAD"], key: false },
  "scheduled-job-alerts.js": { takes: get, clock: true, key: false },
  "scim.js": { takes: ["GET", "POST", "PUT", "PATCH", "DELETE"], demo: 404, key: 503 },
  "sensitive-case-files.js": { takes: post, person: true, key: false },
  "sensitive-content.js": { takes: post, person: true, key: false },
  "sensitive-form-files.js": { takes: post, person: true, key: false },
  "steward-email-intake.js": { takes: post, person: true, key: false, open: true },
  "task-files-reconcile.js": { takes: both, clock: true, person: true, key: 503 },
  "twilio-inbound.js": { takes: post, key: false, open: true },
  "twilio-send.js": { takes: post, demo: 409, key: false },
  "twilio-status.js": { takes: post, key: false, open: true },
};
const routes = Object.entries(ROUTES);
const having = (key) => routes.filter(([, route]) => route[key]);

const MODULES = import.meta.glob(["../api/**/*.js", "!../api/_lib/**"]);
let network;
async function ask(name, { method, host = "app.unionground.test", origin = `https://${host}`, token, body = {} }) {
  const { default: handler } = await MODULES[`../api/${name}`]();
  const out = { status: 0 };
  const response = {
    status(code) { out.status = code; return this; }, writeHead(code) { out.status = code; return this; },
    setHeader() { return this; }, getHeader() {}, write() {}, on() { return this; }, once() { return this; },
    end() { return this; }, send() { return this; },
  };
  const request = {
    method, url: `/api/${name.slice(0, -3)}`, query: {}, body, socket: {}, on() { return this; },
    headers: { host, ...(origin ? { origin } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
  };
  network.mockClear();
  await handler(request, response);
  return { status: out.status, asked: network.mock.calls.length };
}
const shut = (status) => ({ status, asked: 0 });

beforeEach(() => {
  for (const [key, value] of Object.entries(ENV)) vi.stubEnv(key, value);
  network = vi.fn(async () => { throw new Error("the door let this call through to the network"); });
  vi.stubGlobal("fetch", network);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("the door of every server route", () => {
  it("has a line here for every route file, and no line for a route that is gone", () => {
    const files = readdirSync("api", { recursive: true }).filter((name) => name.endsWith(".js") && !name.startsWith("_lib/"));
    expect(Object.keys(ROUTES).sort()).toEqual(files.sort());
  });

  it.each(routes)("%s takes only its own methods", async (name, route) => {
    for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].filter((entry) => !route.takes.includes(entry))) {
      const answer = await ask(name, { method, token: "somebody" });
      expect(route.looks ? { status: answer.status } : answer, method).toEqual(route.looks ? { status: route.door } : shut(route.door ?? 405));
    }
  });

  it.each(having("person"))("%s refuses a caller who names nobody", async (name, route) => {
    for (const method of route.takes.filter((entry) => entry === "POST" || !route.takes.includes("POST"))) {
      expect(await ask(name, { method }), method).toEqual(shut(401));
    }
  });

  it.each(having("clock"))("%s runs on the clock only with the scheduler's exact secret", async (name, route) => {
    for (const token of [undefined, "somebody", `${ENV.CRON_SECRET}x`, ENV.CRON_SECRET.slice(1), ENV.CRON_SECRET.toUpperCase()]) {
      expect(await ask(name, { method: "GET", token }), String(token)).toEqual(shut(401));
    }
    vi.stubEnv("CRON_SECRET", "");
    for (const token of [undefined, "undefined", "null"]) expect(await ask(name, { method: "GET", token }), "no secret set").toEqual(shut(route.unset ?? 503));
  });

  it.each(having("demo"))("%s is closed on the demo site", async (name, route) => {
    for (const method of route.takes) {
      expect(await ask(name, { method, host: "unionground.invalid", origin: null, token: "somebody" }), method).toEqual(shut(route.demo));
    }
  });

  it.each(having("key"))("%s says so when its server key is missing, before it asks anybody", async (name, route) => {
    const method = route.takes.includes("POST") && !route.clock ? "POST" : "GET";
    const call = { method, token: method === "GET" ? ENV.CRON_SECRET : "somebody" };
    // With the key the same call gets further: it is the key that is missing below, and nothing else.
    expect(await ask(name, call)).not.toEqual(shut(route.key));
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(await ask(name, call)).toEqual(shut(route.key));
  });

  it.each(routes.filter(([, route]) => !route.open && route.takes.includes("POST")))("%s refuses a page of another site", async (name) => {
    for (const origin of ["https://attacker.example", "https://app.unionground.test.attacker.example", "http://app.unionground.test", "null"]) {
      expect(await ask(name, { method: "POST", origin, token: "somebody" }), origin).toEqual(shut(403));
    }
  });
});

describe("the shared part of every door", () => {
  const asks = (host, origin) => validateMutationOrigin({ method: "POST", headers: { host, origin } }, { NODE_ENV: "production", VERCEL_URL: "https://preview-one.vercel.app/" });

  it("takes a sent form only from its own address, written in full and without a port", () => {
    expect(asks("app.unionground.test", "https://app.unionground.test")).toBe(true);
    // A preview address is not an approved site here, the deployment's own included.
    expect(asks("preview-one.vercel.app", "https://preview-one.vercel.app")).toBe(false);
    for (const [host, origin] of [
      ["app.unionground.test:8443", "https://app.unionground.test"], ["app.unionground.test", "https://app.unionground.test:8443"], ["app.unionground.test", "https://app.unionground.test/"], ["app.unionground.test", "https://app.unionground.test/page"],
      ["app.unionground.test", "https://somebody@unionground.test"], ["app.unionground.test", "https://app.unionground.test?x"], ["app.unionground.test", "https://app.unionground.test#x"], ["app.unionground.test", "no address"],
      ["preview-two.vercel.app", "https://preview-two.vercel.app"], ["localhost:3000", "http://localhost:3000"], ["", "https://app.unionground.test"],
    ]) expect(asks(host, origin), `${host} ${origin}`).toBe(false);
  });

  it("tells no more of a database refusal than its code, and never takes silence for an answer", async () => {
    const call = async (body, { status = 400, name = "some_function", knownRefusal } = {}) => {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(status === 204 ? null : body, { status })));
      try { return await supabaseRpc("https://db.example", "key", "token", name, {}, { knownRefusal }); } catch (error) { return { ...error, message: error.message }; }
    };
    const refusal = { code: "42501", message: "Ana Fictional may not", details: "wait", hint: "ask Ana" };
    expect(await call(JSON.stringify(refusal))).toEqual({ message: "some_function-failed", status: 400, code: "42501", details: "wait" });
    for (const body of ["", "<html>", "null", "7", JSON.stringify({ code: 42501, details: { a: 1 } })]) expect(await call(body, { status: 502 }), body).toEqual({ message: "some_function-failed", status: 502, code: null, details: null });
    const known = { code: "42501", message: refusal.message };
    expect(await call(JSON.stringify(refusal), { knownRefusal: known })).toMatchObject({ knownRefusal: true });
    for (const other of [{ ...known, code: "22023" }, { ...known, message: "else" }, {}]) expect(await call(JSON.stringify(refusal), { knownRefusal: other })).not.toHaveProperty("knownRefusal");
    const approval = (code, name) => call(JSON.stringify({ code, hint: "admin-approval-required" }), { name });
    expect([(await approval("42501", "begin_mfa_reset")).hint, (await approval("42501", "create_member_invitation")).hint, (await approval("22023", "begin_mfa_reset")).hint, (await approval("42501", "some_function")).hint]).toEqual(["admin-approval-required", "admin-approval-required", undefined, undefined]);
    expect((await call(JSON.stringify({ code: "42501", hint: SHARED_DEMO_PRACTICE_ONLY_HINT }))).hint).toBe(SHARED_DEMO_PRACTICE_ONLY_HINT);
    expect(await call(null, { status: 204 })).toBeNull();
    expect(await call("", { status: 200 })).toEqual({ message: "some_function-empty-response" });
  });
});

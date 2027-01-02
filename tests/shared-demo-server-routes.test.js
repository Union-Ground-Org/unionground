// @vitest-environment node
//
// #16388. These routes save with the server's own key, so the database cannot
// tell that a shared demo visitor asked, or they lose its answer. They answer practice themselves,
// before anything is looked up, fetched, saved or sent. Here the real handlers
// run on the demo's address over a network that writes down every request.
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import invitations from "../api/admin-invitations.js";
import calendarOAuth from "../api/calendar-oauth.js";
import chapterVerification from "../api/chapter-lifecycle-verification.js";
import { pinnedSampleSupabaseOrigin, samplePersonas } from "../src/lib/sampleBackend.js";

// This edition ships no approved site or backend, so the suite uses fictional ones, a demo site among them.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());
vi.mock("../src/lib/sampleBackend.js", async (importOriginal) =>
  (await import("./helpers/b00-pinned-sample-backend.js")).pinnedSampleBackendModule(await importOriginal()));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "psgfictionalproject"));

const DATABASE = pinnedSampleSupabaseOrigin();
const SEVEN = samplePersonas().map(({ hat, email }) => [hat, email]);
const REAL = [["an ordinary person", "an.officer@example.org"], ["an ordinary account of the demo's union", "someone@loadtest.example.com"]];
const ID = "10000000-0000-4000-8000-000000016388";
const ORG = "20000000-0000-4000-8000-000000016388";
const PRACTICE = { code: "shared-demo-practice-only", hint: "shared-demo-practice-only" };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
const token = (claims) => `h.${Buffer.from(JSON.stringify({ sub: ID, ...claims })).toString("base64url")}.s`;

// What each route needs from the database for a person it lets through.
const ANSWERS = {
  civic_is_org_officer: true,
  consume_member_invitation_accept_limit: { allowed: true, remaining: 19 },
  civic_consume_photo_copy_limit: { allowed: true },
  authorize_calendar_oauth_start: { status: "pending" },
  save_calendar_oauth_state: { ok: true },
  request_dues_stripe_connection: { organizationId: ORG, selectedHat: "admin" },
  get_pending_dues_stripe_oauth_exchange: { state: "none" },
  save_dues_stripe_oauth_state: { ok: true },
  create_dues_checkout_reservation: { hostedCheckoutUrl: "https://payments.example.org/session" },
  get_admin_org_structure: { scope: "organization", chapters: [{ id: "lab-north" }] },
  verify_chapter_connection_setup: { status: "active" },
};
let sent; let signedIn; let fetched;
beforeEach(() => {
  sent = []; fetched = []; signedIn = { id: ID };
  for (const [name, value] of Object.entries({
    VITE_APP_SURFACE: "demo", SAMPLE_SUPABASE_URL: DATABASE, SAMPLE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_sample", SAMPLE_SUPABASE_SERVICE_ROLE_KEY: "sb_secret_sample",
    SAMPLE_GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "calendar-client", SAMPLE_GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "calendar-secret-16388",
    SAMPLE_CALENDAR_OAUTH_TOKEN_WRAP_KEY: Buffer.alloc(32, 7).toString("base64"),
    SAMPLE_STRIPE_DUES_CLIENT_ID: "ca_16388", SAMPLE_STRIPE_DUES_SECRET_KEY: "sk_test_16388", SAMPLE_STRIPE_DUES_WEBHOOK_SECRET: "whsec_16388",
    // Production mail settings must not help on the demo either.
    RESEND_API_KEY: "re_production", NOTIFY_FROM_ADDRESS: "Union Ground <notify@example.org>", INVITATION_APP_ORIGIN: "https://app.unionground.test", INVITATION_RATE_LIMIT_SECRET: "s".repeat(40),
  })) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", vi.fn(async (url, init = {}) => {
    const target = String(url), name = target.split("/rest/v1/rpc/")[1] ?? target.replace(DATABASE, "");
    sent.push([name, init.body ? String(init.body) : ""]);
    const reply = (status, body) => new Response(body === null ? null : JSON.stringify(body), { status });
    if (target === `${DATABASE}/auth/v1/user`) return signedIn ? reply(200, signedIn) : reply(401, {});
    if (Object.hasOwn(ANSWERS, name)) return reply(200, ANSWERS[name]);
    if (target.startsWith(`${DATABASE}/rest/v1/civic_official_photos`)) return reply(201, null);
    throw new Error(`unexpected request: ${target}`);
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

// The photo's own web request, outside fetch.
const web = { resolver: async () => [{ address: "93.184.216.34", family: 4 }], requester: (options, onResponse) => {
  const request = new EventEmitter();
  request.destroy = () => {};
  request.end = () => { fetched.push(options.path); queueMicrotask(() => {
    const response = Object.assign(new EventEmitter(), { statusCode: 200, headers: {}, resume() {} });
    onResponse(response); response.emit("data", JPEG); response.emit("end");
  }); };
  return request;
} };
async function run(handler, body, bearer) {
  const out = { status: 0, headers: {}, body: null };
  const response = { status(code) { out.status = code; return this; }, setHeader(name, value) { out.headers[name] = value; return this; }, end(text) { out.body = text ? JSON.parse(text) : null; } };
  await handler({ method: "POST", query: {}, body, headers: { host: "unionground.invalid", authorization: `Bearer ${bearer}` } }, response, web);
  return out;
}
// Calendar connections belong to the member app's own address: on the demo address this
// edition refuses them to everybody, before anything is saved.
const ROUTES = [
  ["connecting one's own calendar", calendarOAuth, { provider: "google" }, null],
  ["the public note on a campaign's connection", chapterVerification, { action: "verify-connection", chapterId: "lab-north", capability: "cba", status: "active", publicMessage: "Ask Fictional Colleague" }, "verify_chapter_connection_setup"],
];

describe.each(ROUTES)("%s", (_, handler, body, saves) => {
  it.each(SEVEN)("is practice for the demo's %s, and nothing leaves the server", async (_hat, email) => {
    for (const address of [email, email.toUpperCase()]) {
      const out = await run(handler, body, token({ email: address }));
      expect(out.status).toBe(403);
      expect(out.body).toMatchObject(PRACTICE);
      expect(out.headers["Set-Cookie"]).toBeUndefined();
    }
    expect([sent, fetched]).toEqual([[], []]);
  });

  // The token names no address, or cannot be read: the sign-in service does.
  it.each([["without an address", token({})], ["that cannot be read", "opaque-token"]])("is practice for a demo account with a token %s, and nothing is saved", async (_what, bearer) => {
    signedIn = { id: ID, email: SEVEN[0][1] };
    const out = await run(handler, body, bearer);
    expect(out.status).toBe(403);
    expect(out.body).toMatchObject(PRACTICE);
    expect(sent.map(([name]) => name)).toEqual(["/auth/v1/user"]);
    expect(fetched).toEqual([]);
  });

  it.each(REAL)("is never called practice for %s", async (_who, email) => {
    signedIn = { id: ID, email };
    const out = await run(handler, body, token({ email }));
    expect(out.status).toBe(saves ? 200 : 409);
    if (saves) expect(sent.map(([name]) => name)).toContain(saves);
    else expect(sent.map(([name]) => name).filter((name) => name.startsWith("save_"))).toEqual([]);
  });

  it("is never called practice for a real person whose address nobody names", async () => {
    expect((await run(handler, body, "opaque-token")).status).toBe(saves ? 200 : 409);
    expect((await run(handler, body, token({ user_metadata: { email: SEVEN[0][1] } }))).status).toBe(saves ? 200 : 409);
  });

  it("still sends a refused session away as signed out", async () => {
    signedIn = null;
    expect((await run(handler, body, token({ email: REAL[0][1] }))).status).toBe(401);
  });
});

// The demo's own settings shut this route: it has no mail settings there.
it.each([
  ["a member's own invitation", { action: "member-send", email: "colleague@example.org", fullName: "Fictional Colleague", locale: "en" }],
  ["a roster officer's invitation", { action: "create", source: "roster", office: true, chapterId: "lab-north", email: "colleague@example.org", fullName: "Fictional Colleague", locale: "en" }],
])("%s is not available on the demo, for a demo visitor or anybody else, and nothing leaves the server", async (_, body) => {
  for (const [, email] of [...SEVEN, ...REAL]) expect(await run(invitations, body, token({ email }))).toMatchObject({ status: 404, body: { error: "not-available" } });
  expect(sent).toEqual([]);
});

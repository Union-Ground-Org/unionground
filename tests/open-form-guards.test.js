// @vitest-environment node
//
// Four doors that anyone can use without an account: "stop writing to me", the
// link that confirms it, the one-click stop in a mail, and "take this form
// down". And the door through which a steward's calendar comes back from
// Google or Microsoft. Nobody is signed in there, so the address of the page,
// the settings of the server and the shape of the request are all there is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import calendar from "../api/calendar-oauth.js";
import stop from "../api/public-interest-stop.js";
import confirm from "../api/public-interest-stop-confirm.js";
import unsubscribe from "../api/public-interest-unsubscribe.js";
import { hashOAuthBrowserBinding } from "../api/_lib/calendarOAuth.js";
import { CALENDAR_OAUTH_SCOPES } from "../src/features/calendarFreeBusy/config.js";

// This edition trusts no portal and pins no SAMPLE project, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));
vi.mock("../src/lib/sampleBackend.js", async (importOriginal) =>
  (await import("./helpers/b00-pinned-sample-backend.js")).pinnedSampleBackendModule(await importOriginal()));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project"));

vi.mock("../api/_lib/legalReleaseGate.js", () => ({
  runVerifiedServerLegalOperation: async () => ({ ran: false }),
}));

const BASE = "https://project.supabase.co";
const SITE = "https://app.unionground.test";
const NETWORK = { "x-vercel-forwarded-for": "203.0.113.7" };
const TOKEN = "stop-confirm-proof-".padEnd(43, "x");

const reply = (value, status = 200) => new Response(value === undefined ? "" : JSON.stringify(value), { status });
function backend(answer) {
  const calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url, options = {}) => {
    calls.push({ url: String(url), name: String(url).split("/rpc/")[1], options, body: options.body });
    return typeof answer === "function" ? answer(String(url)) : reply(answer);
  }));
  return calls;
}
async function send(handler, request) {
  const out = { status: 0, headers: {}, text: "" };
  const response = { status(code) { out.status = code; return this; }, setHeader(name, value) { out.headers[name] = value; return this; }, end(text) { out.text = String(text ?? ""); return this; } };
  await handler({ query: {}, socket: {}, ...request }, response);
  return { ...out, body: out.text.startsWith("{") ? JSON.parse(out.text) : null };
}

beforeEach(() => {
  for (const [name, value] of Object.entries({
    VITE_SUPABASE_URL: BASE, VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test", SUPABASE_SERVICE_ROLE_KEY: "service-test", VITE_APP_SURFACE: "saas",
    SAMPLE_SUPABASE_URL: "https://psgfictionalsample.supabase.co", SAMPLE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_sample", SAMPLE_SUPABASE_SERVICE_ROLE_KEY: "service-sample",
    PUBLIC_SITE_APP_ORIGIN: SITE, PUBLIC_INTEREST_RATE_LIMIT_SECRET: "a-rate-limit-word-of-more-than-32-signs", RESEND_API_KEY: "mail-test", NOTIFY_FROM_ADDRESS: "Union Ground <no-reply@unionground.test>",
  })) vi.stubEnv(name, value);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const DOORS = [
  ["the stop form", stop, { email: "member@example.org", locale: "en", website: "" }, "accepted", { accepted: true, pending: false }],
  ["the stop confirmation", confirm, { token: TOKEN }, "confirmed", { confirmed: true }],
];

describe.each(DOORS)("%s", (_door, handler, body, done, answer) => {
  const post = (change = {}) => send(handler, { method: "POST", url: "/api/door", headers: { origin: SITE, host: "app.unionground.test", ...NETWORK }, body, ...change });

  it("takes the request as an object or as text", async () => {
    const calls = backend(answer);
    for (const sent of [body, JSON.stringify(body)]) expect(await post({ body: sent })).toMatchObject({ status: 200, body: { [done]: true } });
    expect(calls).toHaveLength(2);
  });

  it("takes nothing else", async () => {
    const calls = backend(answer);
    for (const sent of ["{", "null", "7", "[]", [body], JSON.stringify([body]), null, undefined]) expect((await post({ body: sent })).status, String(sent)).toBe(400);
    expect(calls).toEqual([]);
  });

  it.each([
    ["the site's address has a path", "PUBLIC_SITE_APP_ORIGIN", `${SITE}/app`],
    ["the site's address is no address", "PUBLIC_SITE_APP_ORIGIN", "app.unionground.test"],
    ["the database's address has a path", "VITE_SUPABASE_URL", `${BASE}/other`],
  ])("is closed when %s", async (_case, name, value) => {
    const calls = backend(answer);
    vi.stubEnv(name, value);
    const origin = name === "PUBLIC_SITE_APP_ORIGIN" ? value : SITE;
    expect((await post({ headers: { origin, host: "app.unionground.test", ...NETWORK } })).status).toBe(503);
    expect(calls).toEqual([]);
  });
});

describe("the stop form", () => {
  const post = (body) => send(stop, { method: "POST", url: "/api/public-interest-stop", headers: { origin: SITE, host: "app.unionground.test", ...NETWORK }, body: { email: "member@example.org", ...body } });

  it("asks for one whole mail address", async () => {
    const calls = backend({ accepted: true });
    for (const email of [`${"a".repeat(250)}@example.org`, "one two@example.org", "one@example.org two", "a@b@example.org", "a@example"]) expect((await post({ email })).status, email).toBe(400);
    expect(calls).toEqual([]);
  });

  it("writes the hidden field down as empty", async () => {
    const calls = backend({ accepted: true });
    for (const website of [undefined, "", " "]) expect((await post({ website })).status).toBe(200);
    expect(calls.map((call) => JSON.parse(call.body).p_website)).toEqual(["", "", ""]);
  });

  it("sends a mail only when there is something to confirm, and says so when it did not leave", async () => {
    const quiet = backend({ accepted: true });
    expect((await post()).status).toBe(200);
    expect(quiet).toHaveLength(1);
    const failed = backend((url) => { if (url.startsWith(BASE)) return reply({ accepted: true, pending: true }); throw new TypeError("offline"); });
    expect(await post()).toMatchObject({ status: 503, body: { error: "stop-unavailable" } });
    expect(failed.length).toBeGreaterThan(1);
  });
});

describe("the one-click stop in a mail", () => {
  const url = `/api/public-interest-unsubscribe?t=${TOKEN}`;
  const click = (change = {}) => send(unsubscribe, { method: "POST", url, headers: { host: "app.unionground.test", ...NETWORK }, ...change });

  it("reads the code from the address when the server did not", async () => {
    const calls = backend({ confirmed: true });
    expect(await click()).toMatchObject({ status: 200, body: { unsubscribed: true } });
    expect(await click({ url: "/api/public-interest-unsubscribe", query: { t: TOKEN } })).toMatchObject({ status: 200 });
    expect(calls.map((call) => call.name)).toEqual(["confirm_public_interest_unsubscribe", "confirm_public_interest_unsubscribe"]);
    expect(JSON.parse(calls[0].body)).toEqual(JSON.parse(calls[1].body));
    expect(JSON.stringify(calls.map((call) => call.body))).not.toContain(TOKEN);
    for (const wrong of [undefined, "", "/api/public-interest-unsubscribe", "http://[", `${url}x`]) expect((await click({ url: wrong })).status, String(wrong)).toBe(400);
    expect(calls).toHaveLength(2);
  });

  it("changes nothing when the link is only opened", async () => {
    const calls = backend({ confirmed: true });
    const opened = await click({ method: "GET" });
    expect([opened.status, opened.text.includes("<form method=\"post\"")]).toEqual([200, true]);
    expect(calls).toEqual([]);
  });

  it("answers a person with a page and a mail server with data", async () => {
    backend({ confirmed: true });
    const headers = { host: "app.unionground.test", ...NETWORK };
    expect((await click({ headers: { ...headers, "sec-fetch-mode": "navigate" } })).text).toMatch(/^<!doctype html>/);
    expect((await click({ headers: { ...headers, accept: "text/html" } })).text).toMatch(/^<!doctype html>/);
    expect((await click({ headers: { ...headers, "sec-fetch-mode": "cors" } })).body).toEqual({ unsubscribed: true });
  });

  it("asks nothing without its settings or without knowing the network", async () => {
    const calls = backend({ confirmed: true });
    expect(await click({ headers: { host: "app.unionground.test" } })).toMatchObject({ status: 400, body: { error: "invalid-unsubscribe-link" } });
    for (const [name, value] of [["VITE_SUPABASE_URL", ""], ["SUPABASE_SERVICE_ROLE_KEY", ""], ["PUBLIC_INTEREST_RATE_LIMIT_SECRET", "short"]]) {
      vi.stubEnv(name, value);
      expect(await click(), name).toMatchObject({ status: 503, body: { error: "unsubscribe-unavailable" } });
      vi.stubEnv(name, { VITE_SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: "service-test", PUBLIC_INTEREST_RATE_LIMIT_SECRET: "a-rate-limit-word-of-more-than-32-signs" }[name]);
    }
    expect(calls).toEqual([]);
  });
});

describe("a calendar that comes back from Google or Microsoft", () => {
  const BINDING = "b".repeat(43);
  const cookie = `calendar_oauth_binding_google=${BINDING}`;
  const saved = { provider: "google", codeVerifier: "verifier", redirectUri: `${SITE}/api/calendar-oauth`, stewardId: "steward-1" };
  const back = (change = {}) => send(calendar, { method: "GET", url: "/api/calendar-oauth", headers: { host: "app.unionground.test", cookie }, query: { code: "code", state: "state" }, ...change });
  const start = (change = {}) => send(calendar, { method: "POST", url: "/api/calendar-oauth", headers: { host: "app.unionground.test", authorization: "Bearer member" }, body: { provider: "google" }, ...change });
  const world = (tokens = { access_token: "a", refresh_token: "refresh-1", token_type: "Bearer" }) => backend((url) => {
    if (url.includes("consume_calendar_oauth_state")) return reply(saved);
    if (url.includes("googleapis.com")) return reply(tokens);
    if (url.includes("/auth/v1/user")) return reply({ id: "steward-1" });
    return reply({ ok: true });
  });
  beforeEach(() => {
    vi.stubEnv("GOOGLE_CALENDAR_OAUTH_CLIENT_ID", "client-id");
    vi.stubEnv("GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET", "client-word-of-16-signs");
    vi.stubEnv("CALENDAR_OAUTH_TOKEN_WRAP_KEY", "a-wrapping-word-of-more-than-32-signs");
  });

  it("is kept for the steward who asked, with the access that was given", async () => {
    const calls = world({ access_token: "a", refresh_token: "refresh-1", token_type: "Bearer", scope: "only-this" });
    expect((await back()).headers.Location).toBe(`${SITE}/m?calendar=pending`);
    const kept = JSON.parse(calls.at(-1).body);
    expect(kept).toMatchObject({ p_steward: "steward-1", p_provider: "google", p_scopes: "only-this" });
    expect(JSON.stringify(kept)).not.toContain("refresh-1");
    expect(JSON.parse(calls[0].body)).toEqual({ p_state: "state", p_browser_binding_hash: hashOAuthBrowserBinding(BINDING) });
    const plain = world();
    await back();
    expect(JSON.parse(plain.at(-1).body).p_scopes).toBe(CALENDAR_OAUTH_SCOPES.google);
  });

  it("is not taken from a browser that never asked", async () => {
    const calls = world();
    for (const other of [undefined, "", "calendar_oauth_binding_google=short", `calendar_oauth_binding_other=${BINDING}`]) {
      expect((await back({ headers: { host: "app.unionground.test", cookie: other } })).headers.Location).toBe(`${SITE}/m?calendar=error`);
    }
    expect(calls).toEqual([]);
    expect(console.error).toHaveBeenLastCalledWith("[calendar-oauth]", { kind: "callback_refused", reason: "browser_binding_missing" });
  });

  it("is not fetched while one of our own settings is missing", async () => {
    for (const name of ["GOOGLE_CALENDAR_OAUTH_CLIENT_ID", "GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET"]) {
      const calls = world();
      vi.stubEnv(name, "");
      expect((await back()).headers.Location, name).toBe(`${SITE}/m?calendar=unset`);
      expect(calls.map((call) => call.name)).toEqual(["consume_calendar_oauth_state"]);
      vi.stubEnv(name, "client-word-of-16-signs");
    }
  });

  it("comes back to the demo when the demo asked", async () => {
    world();
    expect((await back({ headers: { host: "unionground.invalid" }, query: { error: "denied" } })).headers.Location).toBe("/m?calendar=error");
  });

  it("is never taken from a sent form", async () => {
    const calls = world();
    expect((await back({ method: "POST", headers: { host: "app.unionground.test", origin: SITE, cookie } })).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("starts only on our own address, for ten minutes", async () => {
    const calls = world();
    const before = Date.now();
    const started = await start();
    expect(started).toMatchObject({ status: 200, body: { ok: true, provider: "google" } });
    expect(Date.parse(started.body.startedAt)).toBeGreaterThanOrEqual(before);
    const ends = Date.parse(JSON.parse(calls.find((call) => call.name === "save_calendar_oauth_state").body).p_expires_at);
    expect(ends).toBeGreaterThanOrEqual(before + 600000);
    expect(ends).toBeLessThanOrEqual(Date.now() + 600000);
    const elsewhere = world();
    expect(await start({ headers: { host: "copy.example.org", authorization: "Bearer member" } })).toMatchObject({ status: 409, body: { ok: false, error: "activation_unset" } });
    vi.stubEnv("CALENDAR_OAUTH_TOKEN_WRAP_KEY", "short");
    expect(await start()).toMatchObject({ status: 409, body: { ok: false, error: "activation_unset" } });
    expect(elsewhere.filter((call) => call.name)).toEqual([]);
  });

  it("says that it is not set up when the database is not", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(await start()).toMatchObject({ status: 503, body: { ok: false, error: "not_configured" } });
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-test");
    world();
    expect(await send(calendar, { method: "GET", headers: { host: "app.unionground.test", authorization: "Bearer member" } })).toMatchObject({ status: 200, body: { ok: true, providers: { google: { configured: true }, microsoft: { configured: false } } } });
  });
});

// @vitest-environment node
//
// #16388. An Admin's "new sign-in address" is stored with the server's own key,
// on another person of the demo's union. A shared demo visitor is answered as
// practice, before anything is looked up, stored or sent.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import recovery from "../api/admin-signin-recovery.js";
import { recoverMemberSigninAddress } from "../src/lib/adminSigninRecoveryApi.js";
import { pinnedSampleSupabaseOrigin, samplePersonas } from "../src/lib/sampleBackend.js";

// This edition ships no approved site or backend, so the suite uses fictional ones, a demo site among them.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());
vi.mock("../src/lib/sampleBackend.js", async (importOriginal) =>
  (await import("./helpers/b00-pinned-sample-backend.js")).pinnedSampleBackendModule(await importOriginal()));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "psgfictionalproject"));

const DATABASE = pinnedSampleSupabaseOrigin();
const TARGET = "10000000-0000-4000-8000-000000016388", OPERATION = "20000000-0000-4000-8000-000000016388";
const TYPED = "visitor.own@example.org";
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function run(email) {
  for (const [name, value] of Object.entries({ VITE_APP_SURFACE: "demo", SAMPLE_SUPABASE_URL: DATABASE, SAMPLE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_sample", SAMPLE_SUPABASE_SERVICE_ROLE_KEY: "sb_secret_sample" })) vi.stubEnv(name, value);
  const user = { id: TARGET, email: "fictional.member@loadtest.example.com", app_metadata: {}, banned_until: null };
  const sent = [];
  vi.stubGlobal("fetch", vi.fn(async (url, init = {}) => {
    const path = String(url).replace(DATABASE, ""), body = init.body ? JSON.parse(init.body) : {};
    sent.push(path);
    if (path.includes("begin_member_signin_recovery")) return new Response(JSON.stringify({ accepted: true, operationId: OPERATION, adminRank: "checked" }));
    if (path.includes("finalize_member_signin_recovery")) return new Response(JSON.stringify({ completed: true }));
    if (path.includes("/admin/users/") && init.method === "PUT") {
      if (body.email) user.email = body.email;
      if (body.app_metadata) user.app_metadata = { ...user.app_metadata, ...body.app_metadata };
      if (body.ban_duration) user.banned_until = body.ban_duration === "none" ? null : "2099-01-01T00:00:00Z";
    }
    return new Response(JSON.stringify(path.includes("/rpc/") ? { ended: true } : user));
  }));
  const out = {};
  const response = { status(code) { out.status = code; return this; }, setHeader() { return this; }, end(text) { out.body = JSON.parse(text); } };
  const token = `h.${Buffer.from(JSON.stringify({ sub: OPERATION, email })).toString("base64url")}.s`;
  await recovery({ method: "POST", query: {}, headers: { host: "unionground.invalid", authorization: `Bearer ${token}` },
    body: { userId: TARGET, newEmail: TYPED, reason: "lost_inbox", identityVerified: true } }, response);
  return { ...out, sent, stored: user.email };
}

it.each(samplePersonas().map(({ hat, email }) => [hat, email]))("is practice for the demo's %s, and stores no address", async (_hat, email) => {
  for (const address of [email, email.toUpperCase()]) {
    expect(await run(address)).toMatchObject({ status: 403, body: { hint: "shared-demo-practice-only" }, sent: [], stored: "fictional.member@loadtest.example.com" });
  }
});

it.each(["an.admin@example.org", "someone@loadtest.example.com"])("still changes the address for %s", async (email) => {
  const out = await run(email);
  expect(out.sent.some((path) => path.includes("begin_member_signin_recovery"))).toBe(true);
  expect(out).toMatchObject({ status: 200, stored: TYPED });
});

it("names practice to the Admin page", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "practice-only", hint: "shared-demo-practice-only" }), { status: 403 })));
  await expect(recoverMemberSigninAddress({ access_token: "demo-token" }, { userId: TARGET, newEmail: TYPED, reason: "lost_inbox", identityVerified: true })).rejects.toMatchObject({ code: "practice-only" });
});

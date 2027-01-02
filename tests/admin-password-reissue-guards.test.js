// @vitest-environment node
//
// An admin reissues a member's password in steps: lock the account, end its
// sign-ins, install the new password, email it, unlock. Each step goes on only
// when Supabase Auth's answer is about this member and this very operation.
// These cases run the route against a small account that keeps its state, and
// spoil one answer at a time. Before December 24, 2026 most of these checks
// could be removed with every test green.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../api/admin-password-reissue.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));

const SUPABASE = "https://project.supabase.co";
const MEMBER = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000009";
const OPERATION = "20000000-0000-4000-8000-000000000002";
const FOREIGN = "30000000-0000-4000-8000-000000000003";
const LOCK = "member_signin_recovery_operation_id";
const ISSUED = "union_ground_password_reissue_operation_id";
const STATE = "union_ground_provisioning";
const FAR = "2126-08-21T00:00:00Z";

const reply = (payload, status = 200) => ({ ok: status < 300, status, text: async () => JSON.stringify(payload), json: async () => payload });
const lost = () => { throw new Error("no answer"); };

// spoil: { step: (answer, account) => answer } changes what the route hears,
// after the account itself has changed.
function account(spoil = {}, start = {}) {
  const user = { id: MEMBER, email: "member@example.com", banned_until: null, user_metadata: { language: "en" }, ...start, app_metadata: { [STATE]: "active", ...start.app_metadata } };
  const steps = [];
  const heard = (step, answer) => {
    steps.push(step);
    const count = steps.filter((name) => name === step).length;
    const change = spoil[count > 1 ? `${step} ${count}` : step];
    return reply(...[change ? change(structuredClone(answer), user) : structuredClone(answer)].flat());
  };
  const mail = [];
  const failures = [];
  vi.stubGlobal("fetch", vi.fn(async (input, init = {}) => {
    const url = String(input);
    const body = init.body ? JSON.parse(init.body) : null;
    if (url.endsWith("/rpc/begin_member_password_reissue")) return heard("begin", { accepted: true, adminRank: "checked", operationId: OPERATION });
    if (url.endsWith("/rpc/end_member_auth_sessions")) return heard("end sign-ins", { ended: true });
    if (url.endsWith("/rpc/finalize_member_password_reissue")) return heard("finish", { completed: true });
    if (url.endsWith("/rpc/fail_member_password_reissue")) { failures.push(body.p_failure_code); return heard("record failure", { completed: false }); }
    if (url === "https://api.resend.com/emails") { mail.push(body); return heard("email", { id: "email-1" }); }
    if (url !== `${SUPABASE}/auth/v1/admin/users/${MEMBER}`) throw new Error(`unexpected ${url}`);
    if ((init.method || "GET") === "GET") return heard("read", user);
    if (body.password) user.password = body.password;
    if (body.ban_duration) user.banned_until = body.ban_duration === "none" ? null : FAR;
    user.app_metadata = { ...user.app_metadata, ...body.app_metadata };
    const { password: _never, ...visible } = user;
    return heard(body.password ? "install" : body.ban_duration !== "none" ? "lock" : steps.includes("install") ? "unlock" : "release", visible);
  }));
  return { user, steps, mail, failures };
}

async function reissue(body = { userId: MEMBER, identityVerified: true }) {
  const out = {};
  await handler({ method: "POST", headers: { authorization: "Bearer admin-token" }, body },
    { status(code) { out.status = code; return this; }, setHeader() { return this; }, end(text) { out.body = JSON.parse(text); } });
  return out;
}
const INCOMPLETE = { status: 502, body: { error: "reissue-incomplete" } };
const banned = (user) => user.banned_until === FAR;

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", SUPABASE);
  vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "server-secret-key");
  vi.stubEnv("RESEND_API_KEY", "resend-secret");
  vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <members@example.org>");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

// The four ways an answer can be about something else.
const wrong = {
  "another member": (user) => ({ ...user, id: OTHER }),
  "another operation": (user) => ({ ...user, app_metadata: { ...user.app_metadata, [LOCK]: FOREIGN } }),
  "no operation": (user) => ({ ...user, app_metadata: { ...user.app_metadata, [LOCK]: null } }),
  "an account that is not locked": (user) => ({ ...user, banned_until: null }),
};
const cases = (changes) => Object.entries(changes);

describe("admin password reissue, one spoiled answer at a time", () => {
  it("goes through all steps in order when every answer fits", async () => {
    const seen = account();
    expect(await reissue()).toEqual({ status: 200, body: { completed: true } });
    expect(seen.steps).toEqual(["begin", "read", "lock", "end sign-ins", "install", "email", "unlock", "finish"]);
    expect(banned(seen.user)).toBe(false);
    expect(seen.failures).toEqual([]);
  });

  it.each([
    ["was not accepted", { accepted: false, operationId: OPERATION }],
    ["names no operation", { accepted: true }],
    ["names a malformed operation", { accepted: true, operationId: `${OPERATION}0` }],
    ["is empty", null],
  ])("touches no account when the start %s", async (_name, answer) => {
    const seen = account({ begin: () => answer });
    expect(await reissue()).toEqual(INCOMPLETE);
    expect(seen.steps).toEqual(["begin"]);
  });

  it.each([
    [401, 403, "not-permitted"], [403, 403, "not-permitted"], [409, 409, "reissue-unavailable"],
  ])("answers a start refused with %i", async (status, shown, error) => {
    const seen = account({ begin: () => [{ code: "42501" }, status] });
    expect(await reissue()).toEqual({ status: shown, body: { error } });
    expect(seen.steps).toEqual(["begin"]);
  });

  it.each([
    ["another worker's account", (user) => ({ ...user, id: OTHER })],
    ["an account without an address", (user) => ({ ...user, email: "" })],
    ["a refusal that still carries the account", (user) => [user, 403]],
  ])("locks nothing when the first read gives %s", async (_name, read) => {
    const seen = account({ read });
    expect(await reissue()).toEqual(INCOMPLETE);
    expect(seen.steps).toEqual(["begin", "read", "record failure"]);
    expect(seen.failures).toEqual(["auth_mismatch"]);
  });

  describe("the lock", () => {
    it.each([...cases(wrong), ["a refusal", (user) => [user, 500]], ["no answer", lost]])(
      "installs and emails nothing when the answer is %s, and lifts its own lock again", async (_name, lock) => {
        const seen = account({ lock });
        expect(await reissue()).toEqual(INCOMPLETE);
        expect(seen.steps).toEqual(["begin", "read", "lock", "read", "release", "record failure"]);
        expect(seen.failures).toEqual(["auth_unavailable"]);
        expect(banned(seen.user)).toBe(false);
        expect(seen.user.password).toBeUndefined();
      });

    it.each([
      ...cases(wrong),
      ["an account whose new password is already installed", (user) => ({ ...user, app_metadata: { ...user.app_metadata, [ISSUED]: OPERATION } })],
      ["a refusal", (user) => [user, 500]],
      ["no answer", lost],
    ])("leaves the lock alone when the second look shows %s", async (_name, again) => {
      const seen = account({ lock: lost, "read 2": again });
      expect(await reissue()).toEqual(INCOMPLETE);
      expect(seen.steps).toEqual(["begin", "read", "lock", "read", "record failure"]);
      expect(banned(seen.user)).toBe(true);
    });

    it.each([
      ["a lock that was there before", { banned_until: FAR }],
      ["the lock of another recovery", { app_metadata: { [LOCK]: FOREIGN } }],
      ["the lock over a password this operation installed but never made ready", { app_metadata: { [ISSUED]: OPERATION, [STATE]: "pending" } }],
      ["the lock over this operation's installed password", { banned_until: FAR, app_metadata: { [ISSUED]: OPERATION, [LOCK]: OPERATION } }],
    ])("never lifts %s", async (_name, start) => {
      for (const spoil of [{ lock: lost }, { "end sign-ins": () => ({ ended: false }) }]) {
        const seen = account(spoil, start);
        expect(await reissue()).toEqual(INCOMPLETE);
        expect(seen.steps).not.toContain("release");
        expect(banned(seen.user)).toBe(true);
      }
    });

    it.each([["says it did not", () => ({ ended: false })], ["is refused", () => [{}, 503]], ["gives no answer", lost]])(
      "installs nothing when ending the old sign-ins %s", async (_name, end) => {
        const seen = account({ "end sign-ins": end });
        expect(await reissue()).toEqual(INCOMPLETE);
        expect(seen.steps).toEqual(["begin", "read", "lock", "end sign-ins", "release", "record failure"]);
        expect(banned(seen.user)).toBe(false);
      });
  });

  it.each([
    ...cases(wrong),
    ["another password operation", (user) => ({ ...user, app_metadata: { ...user.app_metadata, [ISSUED]: FOREIGN } })],
    ["an account that is not ready", (user) => ({ ...user, app_metadata: { ...user.app_metadata, [STATE]: "pending" } })],
    ["a refusal", (user) => [user, 500]],
    ["no answer", lost],
  ])("emails nothing and keeps the lock when the new password's answer is %s", async (_name, install) => {
    const seen = account({ install });
    expect(await reissue()).toEqual(INCOMPLETE);
    expect(seen.steps).toEqual(["begin", "read", "lock", "end sign-ins", "install", "record failure"]);
    expect(seen.mail).toEqual([]);
    expect(banned(seen.user)).toBe(true);
  });

  const unfinished = {
    "another member": (user) => ({ ...user, id: OTHER }),
    "an account that is still locked": (user) => ({ ...user, banned_until: FAR }),
    "a recovery that still holds it": (user) => ({ ...user, app_metadata: { ...user.app_metadata, [LOCK]: OPERATION } }),
    "another password operation": (user) => ({ ...user, app_metadata: { ...user.app_metadata, [ISSUED]: FOREIGN } }),
    "an account that is not ready": (user) => ({ ...user, app_metadata: { ...user.app_metadata, [STATE]: "pending" } }),
    "a refusal": (user) => [user, 500],
  };
  it.each(cases(unfinished))("looks again before it calls the unlock done when the answer is %s", async (_name, unlock) => {
    const seen = account({ unlock });
    expect(await reissue()).toEqual({ status: 200, body: { completed: true } });
    expect(seen.steps.slice(-3)).toEqual(["unlock", "read", "finish"]);
    expect(seen.mail).toHaveLength(1);
  });

  it.each(cases(unfinished))("does not finish when the second look gives %s", async (_name, again) => {
    const seen = account({ unlock: () => [{}, 500], "read 2": again });
    expect(await reissue()).toEqual(INCOMPLETE);
    expect(seen.steps).not.toContain("finish");
  });

  it.each([
    ["is locked", { banned_until: FAR }],
    ["is held by a recovery", { app_metadata: { [LOCK]: OPERATION } }],
    ["is not ready", { app_metadata: { [STATE]: "pending" } }],
  ])("does not take an account for finished that %s, although the operation is on it", async (_name, start) => {
    const seen = account({}, { ...start, app_metadata: { [ISSUED]: OPERATION, ...start.app_metadata } });
    expect(await reissue()).toEqual({ status: 200, body: { completed: true } });
    expect(seen.steps).toContain("install");
    expect(seen.mail).toHaveLength(1);
  });

  it("says incomplete, never done, when the end cannot be recorded", async () => {
    for (const finish of [lost, () => [{}, 500], () => ({ completed: "yes" })]) {
      account({ finish });
      expect(await reissue()).toEqual(INCOMPLETE);
      account({ finish }, { app_metadata: { [ISSUED]: OPERATION } });
      expect(await reissue()).toEqual(INCOMPLETE);
      account({ unlock: lost, finish });
      expect(await reissue()).toEqual(INCOMPLETE);
    }
  });

  it("keeps its answer when the failure itself cannot be recorded", async () => {
    const seen = account({ install: lost, "record failure": lost });
    expect(await reissue()).toEqual(INCOMPLETE);
    expect(banned(seen.user)).toBe(true);
  });

  it("asks for an exact member and a stated identity check before it starts anything", async () => {
    const seen = account();
    for (const body of [null, "{", "null", {}, { userId: MEMBER }, { userId: MEMBER, identityVerified: "true" },
      { userId: `${MEMBER}/factors`, identityVerified: true }, { userId: `x${MEMBER}`, identityVerified: true }, { identityVerified: true }]) {
      expect(await reissue(body), JSON.stringify(body)).toEqual({ status: 400, body: { error: "invalid-request" } });
    }
    expect(seen.steps).toEqual([]);
    expect((await reissue(JSON.stringify({ userId: MEMBER, identityVerified: true }))).status).toBe(200);
  });
});

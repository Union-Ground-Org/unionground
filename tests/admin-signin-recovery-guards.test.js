// @vitest-environment node
//
// An admin moves a member's sign-in to a new address: lock the account, end
// its sign-ins, change the address, end them again, unlock. A wrong turn here
// hands an account to a stranger, so every answer of Supabase Auth has to be
// about this member, this address and this operation. The route runs against
// an account that keeps its state, one spoiled answer at a time.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../api/admin-signin-recovery.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));

const SUPABASE = "https://project.supabase.co";
const MEMBER = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000009";
const OPERATION = "20000000-0000-4000-8000-000000000002";
const FOREIGN = "30000000-0000-4000-8000-000000000003";
const LOCK = "member_signin_recovery_operation_id";
const FAR = "2126-08-21T00:00:00Z";
const OLD = "old@example.com";
const NEW = "new@example.com";
const reply = (payload, status = 200) => ({ ok: status < 300, status, text: async () => JSON.stringify(payload), json: async () => payload });
const lost = () => { throw new Error("no answer"); };

function account(spoil = {}, start = {}) {
  const user = { id: MEMBER, email: OLD, banned_until: null, ...start, app_metadata: { ...start.app_metadata } };
  const steps = [];
  const sent = [];
  const heard = (step, answer) => {
    steps.push(step);
    const count = steps.filter((name) => name === step).length;
    const change = spoil[count > 1 ? `${step} ${count}` : step];
    return reply(...[change ? change(structuredClone(answer), user) : structuredClone(answer)].flat());
  };
  vi.stubGlobal("fetch", vi.fn(async (input, init = {}) => {
    const url = String(input);
    const body = init.body ? JSON.parse(init.body) : null;
    sent.push(body);
    if (url.endsWith("/rpc/begin_member_signin_recovery")) return heard("begin", { accepted: true, adminRank: "checked", operationId: OPERATION });
    if (url.endsWith("/rpc/end_member_auth_sessions")) return heard("end sign-ins", { ended: true });
    if (url.endsWith("/rpc/finalize_member_signin_recovery")) return heard("finish", { completed: true });
    if (url.endsWith("/rpc/fail_member_signin_recovery")) return heard(`give up: ${body.p_failure_code}`, { completed: false });
    if (url !== `${SUPABASE}/auth/v1/admin/users/${MEMBER}`) throw new Error(`unexpected ${url}`);
    if ((init.method || "GET") === "GET") return heard("read", user);
    if (body.email) {
      if (!spoil.refused) user.email = body.email;
      return heard("change", user);
    }
    user.banned_until = body.ban_duration === "none" ? null : FAR;
    user.app_metadata = { ...user.app_metadata, ...body.app_metadata };
    return heard(body.ban_duration === "none" ? "unlock" : "lock", user);
  }));
  return { user, steps, sent };
}
const REQUEST = { userId: MEMBER, newEmail: " New@Example.com ", reason: "lost_inbox", identityVerified: true };
async function recover(body = REQUEST) {
  const out = {};
  await handler({ method: "POST", headers: { authorization: "Bearer admin-token" }, body },
    { status(code) { out.status = code; return this; }, setHeader() { return this; }, end(text) { out.body = JSON.parse(text); } });
  return out;
}
const INCOMPLETE = { status: 502, body: { error: "recovery-incomplete" } };
const UNAVAILABLE = { status: 409, body: { error: "recovery-unavailable" } };
const DONE = { status: 200, body: { completed: true } };
const banned = (user) => user.banned_until === FAR;

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", SUPABASE);
  vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "server-secret-key");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const wrong = {
  "another member": (user) => ({ ...user, id: OTHER }),
  "another operation": (user) => ({ ...user, app_metadata: { [LOCK]: FOREIGN } }),
  "no operation": (user) => ({ ...user, app_metadata: { [LOCK]: null } }),
  "an account that is not locked": (user) => ({ ...user, banned_until: null }),
  "a refusal": (user) => [user, 500],
  "no answer": lost,
};

describe("admin sign-in recovery, one spoiled answer at a time", () => {
  it("goes through all steps in order, and tells the database only a digest of the address", async () => {
    const seen = account();
    expect(await recover()).toEqual(DONE);
    expect(seen.steps).toEqual(["begin", "read", "lock", "end sign-ins", "change", "end sign-ins", "unlock", "finish"]);
    expect(seen.user).toMatchObject({ email: NEW, banned_until: null });
    expect(seen.sent[0]).toEqual({ p_target_user: MEMBER, p_new_email_hash: createHash("sha256").update(NEW).digest("hex"), p_reason: "lost_inbox" });
    expect(seen.sent.find((body) => body?.email)).toEqual({ email: NEW, email_confirm: true });
  });

  it("asks for an exact member, a usable address, a known reason and a stated identity check", async () => {
    const seen = account();
    for (const change of [{ userId: `${MEMBER}/factors` }, { userId: `x${MEMBER}` }, { userId: "" }, { newEmail: "new@example" }, { newEmail: "" }, { reason: "because" }, { reason: "" },
      { identityVerified: "true" }, { identityVerified: false }, { identityVerified: undefined }]) {
      expect(await recover({ ...REQUEST, ...change }), JSON.stringify(change)).toEqual({ status: 400, body: { error: "invalid-request" } });
    }
    for (const body of [null, "{", "null"]) expect((await recover(body)).status).toBe(400);
    expect(await recover({ ...REQUEST, newEmail: "someone@agency.gov" })).toEqual({ status: 400, body: { error: "email-domain-blocked" } });
    expect(seen.steps).toEqual([]);
  });

  it.each([[401, 403, "not-permitted"], [403, 403, "not-permitted"], [400, 409, "recovery-unavailable"], [409, 409, "recovery-unavailable"], [422, 409, "recovery-unavailable"], [500, 503, "service-unavailable"], [404, 503, "service-unavailable"]])(
    "answers a start refused with %i", async (status, shown, error) => {
      const seen = account({ begin: () => [{ code: "x" }, status] });
      expect(await recover()).toEqual({ status: shown, body: { error } });
      expect(seen.steps).toEqual(["begin"]);
    });

  it.each([["not accepted", { accepted: false, operationId: OPERATION }], ["without an operation", { accepted: true }], ["with a malformed operation", { accepted: true, operationId: `${OPERATION}0` }], ["empty", null]])(
    "touches no account when the start is %s", async (_name, answer) => {
      const seen = account({ begin: () => answer });
      expect(await recover()).toEqual(INCOMPLETE);
      expect(seen.steps).toEqual(["begin"]);
    });

  it.each([["another member", wrong["another member"]], ["a refusal", wrong["a refusal"]], ["no answer", lost]])("locks nothing when the first read gives %s", async (_name, read) => {
    const seen = account({ read });
    expect(await recover()).toEqual(INCOMPLETE);
    expect(seen.steps).toEqual(["begin", "read"]);
  });

  it.each([
    ["a lock from somebody else's decision", { banned_until: FAR }],
    ["another recovery's lock", { banned_until: FAR, app_metadata: { [LOCK]: FOREIGN } }],
    ["another recovery that is just starting", { app_metadata: { [LOCK]: FOREIGN } }],
  ])("steps back from %s and records it", async (_name, start) => {
    const seen = account({}, start);
    expect(await recover()).toEqual(UNAVAILABLE);
    expect(seen.steps).toEqual(["begin", "read", "give up: auth_unavailable"]);
    expect(seen.user.email).toBe(OLD);
    const unrecorded = account({ "give up: auth_unavailable": lost }, start);
    expect(await recover()).toEqual(INCOMPLETE);
    expect(unrecorded.user.email).toBe(OLD);
  });

  it.each(Object.entries(wrong))("changes nothing when the lock's answer is %s", async (_name, lock) => {
    const seen = account({ lock });
    expect(await recover()).toEqual(INCOMPLETE);
    expect(seen.steps).toEqual(["begin", "read", "lock"]);
    expect(seen.user.email).toBe(OLD);
  });

  it.each([["says no", () => ({ ended: false })], ["is refused", () => [{}, 503]], ["gives no answer", lost]])("keeps the lock when ending the sign-ins %s, before or after the change", async (_name, end) => {
    const before = account({ "end sign-ins": end });
    expect(await recover()).toEqual(INCOMPLETE);
    expect(before.steps.at(-1)).toBe("end sign-ins");
    expect(before.user).toMatchObject({ email: OLD, banned_until: FAR });
    const after = account({ "end sign-ins 2": end });
    expect(await recover()).toEqual(INCOMPLETE);
    expect(after.steps.slice(-2)).toEqual(["change", "end sign-ins"]);
    expect(banned(after.user)).toBe(true);
  });

  it.each([
    ["another member", wrong["another member"]], ["another address", (user) => ({ ...user, email: "somebody@example.com" })], ["the old address", (user) => ({ ...user, email: OLD })],
    ["no address", (user) => ({ ...user, email: null })], ["no answer", lost], ["an outage", (user) => [user, 503]],
  ])("keeps the account locked when the change's answer shows %s", async (_name, change) => {
    const seen = account({ change });
    expect(await recover()).toEqual(INCOMPLETE);
    expect(seen.steps.at(-1)).toBe("change");
    expect(banned(seen.user)).toBe(true);
  });

  describe("an address Auth refuses", () => {
    const refused = { refused: true, change: () => [{ code: "email_exists" }, 422] };
    it("is recorded, and the account opens again as it was", async () => {
      const seen = account(refused);
      expect(await recover()).toEqual(UNAVAILABLE);
      expect(seen.steps).toEqual(["begin", "read", "lock", "end sign-ins", "change", "unlock", "give up: address_unavailable"]);
      expect(seen.user).toMatchObject({ email: OLD, banned_until: null });
    });
    it("stays locked on a second try, which may have left a wrong address behind", async () => {
      const seen = account({ ...refused, begin: () => ({ accepted: true, operationId: OPERATION, retry: true, adminRank: "checked" }) });
      expect(await recover()).toEqual(UNAVAILABLE);
      expect(seen.steps.at(-1)).toBe("change");
      expect(banned(seen.user)).toBe(true);
    });
    it.each([["another member", wrong["another member"]], ["an account still locked", (user) => ({ ...user, banned_until: FAR })],
      ["a recovery that still holds it", (user) => ({ ...user, app_metadata: { [LOCK]: OPERATION } })], ["a refusal", wrong["a refusal"]], ["no answer", lost]])(
      "is not called settled when the unlock shows %s", async (_name, unlock) => {
        const seen = account({ ...refused, unlock });
        expect(await recover()).toEqual(INCOMPLETE);
        expect(seen.steps.at(-1)).toBe("unlock");
      });
    it("is not called settled when it cannot be recorded", async () => {
      account({ ...refused, "give up: address_unavailable": lost });
      expect(await recover()).toEqual(INCOMPLETE);
    });
  });

  it.each([["another member", wrong["another member"]], ["an account still locked", (user) => ({ ...user, banned_until: FAR })],
    ["a recovery that still holds it", (user) => ({ ...user, app_metadata: { [LOCK]: OPERATION } })], ["a refusal", wrong["a refusal"]], ["no answer", lost]])(
    "does not finish when the last unlock shows %s", async (_name, unlock) => {
      const seen = account({ unlock });
      expect(await recover()).toEqual(INCOMPLETE);
      expect(seen.steps).not.toContain("finish");
    });

  it("says incomplete, never done, when the end cannot be recorded", async () => {
    for (const finish of [lost, () => [{}, 500], () => ({ completed: "yes" }), () => null]) {
      account({ finish });
      expect(await recover()).toEqual(INCOMPLETE);
    }
  });

  it("picks up where a lost answer left off: its own lock, or the address already changed", async () => {
    const locked = account({}, { banned_until: FAR, app_metadata: { [LOCK]: OPERATION } });
    expect(await recover()).toEqual(DONE);
    expect(locked.steps).toEqual(["begin", "read", "end sign-ins", "change", "end sign-ins", "unlock", "finish"]);
    const changed = account({}, { email: NEW, banned_until: FAR, app_metadata: { [LOCK]: OPERATION } });
    expect(await recover()).toEqual(DONE);
    expect(changed.steps).toEqual(["begin", "read", "end sign-ins", "unlock", "finish"]);
    const open = account({}, { email: NEW });
    expect(await recover()).toEqual(DONE);
    expect(open.steps).toEqual(["begin", "read", "end sign-ins", "finish"]);
  });
});

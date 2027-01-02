// @vitest-environment node
//
// Small proofs that others rely on: "this session is a restricted one", "this
// card was signed by us", "this address is that network", "the second step of
// this member was reset". Each is only as good as its answer to a broken or
// borrowed proof, so that is what is asked here.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import resetRoute, { tokenSubject } from "../api/admin-mfa-reset.js";
import { requestNetworkBucket } from "../api/_lib/networkAddress.js";
import { resetMemberMfa } from "../src/lib/adminMfaApi.js";

// This edition ships no approved site or backend, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project"));
afterEach(() => { vi.unstubAllGlobals(); });
const token = (claims) => `h.${Buffer.from(typeof claims === "string" ? claims : JSON.stringify(claims)).toString("base64url")}.s`;
describe("the reset of a member's second step", () => {
  const reset = (answer, session = { access_token: "admin" }) => { const fetcher = vi.fn(async () => answer); vi.stubGlobal("fetch", fetcher); return [resetMemberMfa(session, "u1"), fetcher]; };

  it("is asked for in the admin's own name, for one person", async () => {
    const [done, fetcher] = reset(Response.json({ removed: 2, audited: true, notified: true }));
    expect(await done).toEqual({ removed: 2, audited: true, notified: true });
    expect(fetcher.mock.calls).toEqual([["/api/admin-mfa-reset", { method: "POST", headers: { Authorization: "Bearer admin", "Content-Type": "application/json" }, body: "{\"userId\":\"u1\"}" }]]);
    for (const nobody of [null, {}]) { const [refused, never] = reset(Response.json({}), nobody); await expect(refused).rejects.toMatchObject({ code: "unauthenticated" }); expect(never).not.toHaveBeenCalled(); }
  });

  it("tells the admin when the member was not told, or nothing was written down", async () => {
    expect(await reset(Response.json({ removed: "x" }))[0]).toEqual({ removed: 0, audited: true, notified: false });
    expect(await reset(Response.json({ removed: 1, audited: false, notified: "yes" }))[0]).toEqual({ removed: 1, audited: false, notified: false });
  });

  it("is not called done when it was refused or stopped halfway", async () => {
    await expect(reset(Response.json({ error: "factors-left", removed: 1, total: 2 }, { status: 502 }))[0]).rejects.toMatchObject({ code: "factors-left", removed: 1, total: 2 });
    // A page without one of our own codes is no answer: it carries no code, so the
    // Admin reads that the reset is not confirmed, never that it was refused.
    const lost = await reset(new Response("no json", { status: 500 }))[0].catch((error) => error);
    expect(lost).toBeInstanceOf(Error);
    expect([lost.message, lost.code, lost.status, lost.removed, lost.total]).toEqual(["reset-failed", undefined, 500, 0, 0]);
  });
});

describe("the server's part of that reset", () => {
  const [ADMIN, MEMBER, FACTOR] = [randomUUID(), randomUUID(), randomUUID()];
  const post = async (answers = {}, bearer = "admin") => {
    for (const [name, value] of [["VITE_SUPABASE_URL", "https://project.supabase.co"], ["VITE_SUPABASE_PUBLISHABLE_KEY", "public"], ["SUPABASE_SERVICE_ROLE_KEY", "service"]]) vi.stubEnv(name, value);
    const asked = [];
    vi.stubGlobal("fetch", vi.fn(async (url, { method = "GET" } = {}) => {
      const name = `${method} ${String(url).split("/v1/").at(-1).replace("rpc/", "").replace(MEMBER, "member").replace(FACTOR, "factor")}`;
      asked.push(name);
      const [body, status] = answers[name] ?? { "GET user": [{ id: ADMIN }], "POST authorize_mfa_reset": [{ authorized: true, adminRank: "checked" }], "POST begin_mfa_reset": [{ resetAt: "2026-12-24T12:00:00Z", adminRank: "checked" }], "GET admin/users/member/factors": [[{ id: FACTOR }]] }[name] ?? [{ notified: true }];
      return Response.json(body, { status: status ?? 200 });
    }));
    const out = {};
    await resetRoute({ method: "POST", headers: { host: "app.unionground.test", authorization: `Bearer ${bearer}` }, body: { userId: MEMBER } }, { status(code) { out.status = code; return this; }, setHeader() { return this; }, end(text) { out.body = JSON.parse(text); } });
    return { ...out, asked };
  };
  afterEach(() => { vi.unstubAllEnvs(); });

  it("removes the factor only after the database allowed it and closed the old sessions", async () => {
    const { status, body, asked } = await post();
    expect([status, body.removed, asked.slice(0, 5)]).toEqual([200, 1, ["GET user", "POST authorize_mfa_reset", "POST begin_mfa_reset", "GET admin/users/member/factors", "DELETE admin/users/member/factors/factor"]]);
  });

  it.each([408, 429, 500])("takes no answer (%s) for neither a yes nor a no", async (status) => {
    for (const step of ["POST authorize_mfa_reset", "POST begin_mfa_reset"]) {
      const out = await post({ [step]: [{ authorized: true }, status] });
      expect([out.status, out.body.error, out.asked.at(-1)]).toEqual([503, "auth-service-unavailable", step]);
    }
  });

  it("reads the list of factors only from a good answer", async () => {
    const { status, body, asked } = await post({ "GET admin/users/member/factors": [[{ id: FACTOR }], 500] });
    expect([status, body.removed, asked.some((one) => one.startsWith("DELETE"))]).toEqual([502, 0, false]);
  });

  it("knows whose sign-in it holds only from a whole one", () => {
    expect(tokenSubject(token({ sub: ` ${ADMIN} ` }))).toBe(ADMIN);
    for (const wrong of [undefined, "", token({ sub: ADMIN }).slice(0, -2), `${token({ sub: ADMIN })}.more`, token({ sub: [ADMIN] }), token({ sub: 7 }), token({ sub: "admin" }), token("no json"), token("null")]) expect(tokenSubject(wrong), String(wrong)).toBe("");
  });
});

describe("the network a request is counted by", () => {
  const bucket = (address) => requestNetworkBucket({ headers: { "x-vercel-forwarded-for": address } });

  it("is one for one connection, however its address is written", () => {
    const home = bucket("2001:db8:1:2::1");
    for (const same of ["2001:db8:1:2:ffff::9", "2001:0DB8:0001:0002:0:0:0:1", "[2001:db8:1:2::1]"]) expect(bucket(same), same).toBe(home);
    expect(bucket("::ffff:203.0.113.7")).toBe(bucket("203.0.113.7"));
    const all = ["2001:db8:1:2::1", "2001:db8:1:3::1", "2001:db8:2:2::1", "203.0.113.7", "203.0.113.8"].map(bucket);
    expect(new Set(all).size).toBe(5);
  });

  it("is none for something that is no address", () => {
    for (const wrong of ["", " ", "x", "203.0.113", "203.0.113.7.8", "2001:db8::1::2", "[203.0.113.7", "2001:db8:1:2:3:4:5:6:7", "12345::1", undefined]) expect(bucket(wrong) || null, String(wrong)).toBeNull();
  });
});

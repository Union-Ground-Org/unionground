// @vitest-environment node
//
// A shared computer: one person writes, another signs in. Whatever the first
// person started goes out under their own sign-in or not at all. And the PIN,
// which a stranger at that computer would try first. Each check is asked with
// the case it exists for; a mutation run on December 24, 2026 could remove
// every one without a failing test.
import { describe, expect, it, vi } from "vitest";
import { createAccountSessionClient } from "../src/lib/accountSessionClient.js";
import { emailedAuthLink, parseEmailedAuthLink } from "../src/lib/emailedAuthLink.js";
import { createSessionBoundDataClient } from "../src/lib/sessionBoundDataClient.js";
import { createSessionBoundWriter, WriterSessionChanged } from "../src/lib/sessionBoundWriter.js";
import { inspectAndRemoveBrowserPush, signOutSafely } from "../src/lib/sessionManagement.js";

// This edition ships no approved site or backend, so the suite uses the fictional ones.
vi.mock("../src/lib/emailLinkHosts.js", async () => (await import("./helpers/fictional-provider.js")).emailLinkHostsModule());
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));

const ANA = "10000000-0000-4000-8000-000000000001";
const BEN = "10000000-0000-4000-8000-000000000002";
const signIn = (user, session, refresh = "r1") => ({
  user: { id: user }, refresh_token: refresh,
  access_token: `h.${Buffer.from(JSON.stringify({ sub: user, session_id: session, iat: refresh === "r1" ? 1 : 2 })).toString("base64url")}.s`,
});
const HERS = "40000000-0000-4000-8000-000000000001";
const AGAIN = "40000000-0000-4000-8000-000000000002";
const ana = signIn(ANA, HERS);
const changed = { name: "WriterSessionChanged" };

describe("an account change on a shared computer", () => {
  function desk({ session = ana, now = ana, answer = async () => ({ data: {}, error: null }), install } = {}) {
    const state = { now };
    const calls = [];
    const shared = { auth: {
      setSession: vi.fn(install ?? (async (value) => ({ data: { session: value }, error: null }))),
      admin: { signOut: vi.fn(async () => ({ error: null })) },
    } };
    const api = (kind) => new Proxy({}, { get: (_t, name) => async (...args) => { calls.push([kind, name, args]); return answer(name, state); } });
    const auth = new Proxy({}, { get: (_t, name) => (["mfa", "passkey"].includes(name) ? api(name) : name === "dispose" ? async () => {} : async (...args) => { calls.push([null, name, args]); return answer(name, state); }) });
    const createAccountClient = vi.fn(async () => ({ auth }));
    const clear = vi.fn();
    const writer = { session: async () => state.now };
    const client = createAccountSessionClient({ writer, session, sharedClient: shared, createAccountClient, clearCapturedSession: clear });
    return { client, state, calls, shared, createAccountClient, clear };
  }

  it("is refused without a writer, for another person, and for the same person signed in anew", async () => {
    const none = createAccountSessionClient({ writer: null, session: ana, sharedClient: {}, createAccountClient: vi.fn() });
    await expect(none.updateUser({ password: "x" })).rejects.toMatchObject(changed);
    for (const now of [signIn(BEN, AGAIN), signIn(ANA, AGAIN)]) {
      const seen = desk({ now });
      for (const call of [() => seen.client.updateUser({ password: "x" }), () => seen.client.mfa.unenroll({ factorId: "f" }), () => seen.client.passkey.delete("p"), () => seen.client.getSession(), () => seen.client.signOut()]) await expect(call()).rejects.toMatchObject(changed);
      expect(seen.createAccountClient).not.toHaveBeenCalled();
      expect(seen.shared.auth.admin.signOut).not.toHaveBeenCalled();
      expect(seen.clear).not.toHaveBeenCalled();
    }
  });

  it("goes on after an ordinary renewal of the same sign-in, with the newest token", async () => {
    const renewed = signIn(ANA, HERS, "r2");
    const seen = desk({ now: renewed });
    await seen.client.updateUser({ password: "x" });
    expect(seen.createAccountClient).toHaveBeenCalledWith(renewed, { pkce: false });
    expect(seen.shared.auth.setSession).toHaveBeenCalledWith(renewed);
    await seen.client.signOut({ scope: "global" });
    expect(seen.shared.auth.admin.signOut).toHaveBeenCalledWith(renewed.access_token, "global");
    expect(seen.clear).toHaveBeenCalledWith(renewed);
  });

  it("renews the open sign-in only after an accepted account update", async () => {
    const refused = desk({ answer: async () => ({ data: null, error: { code: "weak_password" } }) });
    await refused.client.updateUser({ password: "x" });
    expect(refused.shared.auth.setSession).not.toHaveBeenCalled();
    const other = desk();
    await other.client.getUser();
    await other.client.reauthenticate();
    await other.client.mfa.updateUser();
    expect(other.shared.auth.setSession).not.toHaveBeenCalled();
    const lost = desk({ install: async () => { throw new Error("no answer"); } });
    expect(await lost.client.updateUser({ password: "x" })).toEqual({ data: {}, error: null });
  });

  it("installs the two-step sign-in only when it is this very sign-in, before and after", async () => {
    const raised = signIn(ANA, HERS, "r2");
    const good = desk({ answer: async () => ({ data: raised, error: null }) });
    expect((await good.client.mfa.verify({ code: "1" })).data).toEqual(raised);
    expect(good.shared.auth.setSession).toHaveBeenCalledWith(raised);
    for (const data of [null, {}, signIn(BEN, AGAIN), signIn(ANA, AGAIN)]) {
      const seen = desk({ answer: async () => ({ data, error: null }) });
      await expect(seen.client.mfa.challengeAndVerify({ code: "1" })).rejects.toMatchObject(changed);
      expect(seen.shared.auth.setSession).not.toHaveBeenCalled();
    }
    const replaced = desk({ answer: async (_name, state) => { state.now = signIn(BEN, AGAIN); return { data: raised, error: null }; } });
    await expect(replaced.client.mfa.verify({ code: "1" })).rejects.toMatchObject(changed);
    expect(replaced.shared.auth.setSession).not.toHaveBeenCalled();
    for (const install of [async () => ({ data: {}, error: { message: "closed" } }), async () => ({ data: { session: signIn(BEN, AGAIN) }, error: null }), async () => ({ data: {}, error: null })]) {
      await expect(desk({ install, answer: async () => ({ data: raised, error: null }) }).client.mfa.verify({ code: "1" })).rejects.toMatchObject(changed);
    }
    const wrongCode = desk({ answer: async () => ({ data: raised, error: { code: "mfa_verification_failed" } }) });
    await wrongCode.client.mfa.verify({ code: "0" });
    await good.client.mfa.listFactors();
    expect(wrongCode.shared.auth.setSession).not.toHaveBeenCalled();
    expect(good.shared.auth.setSession).toHaveBeenCalledTimes(1);
  });

  it("follows a linking address only for the person who asked, and never when told not to", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign } });
    try {
      const url = "https://project.supabase.co/authorize";
      const seen = desk({ answer: async () => ({ data: { url }, error: null }) });
      await seen.client.linkIdentity({ provider: "google", options: { redirectTo: "https://app.unionground.test" } });
      expect(seen.calls[0]).toEqual([null, "linkIdentity", [{ provider: "google", options: { redirectTo: "https://app.unionground.test", skipBrowserRedirect: true } }]]);
      expect(assign).toHaveBeenCalledExactlyOnceWith(url);
      await seen.client.linkIdentity({ provider: "google", options: { skipBrowserRedirect: true } });
      await desk({ answer: async () => ({ data: null, error: { code: "x" } }) }).client.linkIdentity({ provider: "google" });
      await desk({ answer: async () => ({ data: {}, error: null }) }).client.linkIdentity({ provider: "google" });
      const replaced = desk({ answer: async (_name, state) => { state.now = signIn(BEN, AGAIN); return { data: { url }, error: null }; } });
      await expect(replaced.client.linkIdentity({ provider: "google" })).rejects.toMatchObject(changed);
      expect(assign).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("a message started under one sign-in", () => {
  const reads = (value) => ({ auth: { getSession: typeof value === "function" ? value : async () => value } });
  it("has no writer without a whole sign-in, and none when the reader is missing or fails", async () => {
    const make = (session, sharedClient, createSessionClient = () => ({})) => createSessionBoundWriter({ session, sharedClient, createSessionClient });
    for (const session of [null, {}, { user: { id: ANA } }, { access_token: "x" }]) {
      const writer = make(session, reads({ data: { session: ana } }));
      expect([writer.userId, await writer.check()]).toEqual([null, "changed"]);
    }
    for (const shared of [null, {}, { auth: {} }, reads(async () => { throw new Error("no answer"); }), reads({ data: null }), reads({ data: {} }), reads({ error: {}, data: { session: ana } }), reads({ data: { session: { user: { id: ANA } } } }), reads({ data: { session: { access_token: "x" } } })]) {
      const writer = make(ana, shared);
      expect([await writer.check(), await writer.isCurrent()]).toEqual(["unavailable", false]);
      await expect(writer.client()).rejects.toBeInstanceOf(WriterSessionChanged);
    }
    for (const session of [null, signIn(BEN, AGAIN)]) expect(await make(ana, reads({ data: { session } })).check()).toBe("changed");
    for (const build of [undefined, () => null, () => { throw new Error("x"); }]) await expect(createSessionBoundWriter({ session: ana, sharedClient: reads({ data: { session: ana } }), createSessionClient: build }).client()).rejects.toBeInstanceOf(WriterSessionChanged);
  });

  it("reads and writes nothing without its writer", async () => {
    const client = createSessionBoundDataClient(null, { storage: { from: () => ({ getPublicUrl: () => "public" }) } });
    const words = "The account changed before this was sent.";
    for (const call of [() => client.rpc("send"), () => client.from("t").select(), () => client.storage.from("b").upload("p"), () => client.functions.invoke("f"), () => client.auth.getSession(), () => client.auth.getUser()]) await expect((async () => call())()).rejects.toThrow(words);
    expect(client.storage.from("b").getPublicUrl("p")).toBe("public");
  });

  it("keeps an older token out and every other header in", async () => {
    const steps = [];
    const builder = new Proxy({}, { get: (_t, name) => (name === "then" ? undefined : (...args) => { steps.push([name, ...args]); return builder; }) });
    const writer = { client: async () => builder, session: async () => ana, sessionOf: () => ana };
    await createSessionBoundDataClient(writer, {}).rpc("send", { a: 1 }).setHeader("Authorization", "Bearer old").setHeader("x-trace", "1");
    expect(steps).toEqual([["rpc", "send", { a: 1 }], ["setHeader", "x-trace", "1"]]);
    steps.length = 0;
    const uploads = createSessionBoundDataClient(writer, {}, { formUploadExpiryNotices: true });
    await uploads.rpc("send");
    expect(steps).toEqual([["rpc", "send"]]);
    await uploads.rpc("register_member_form_file");
    expect(steps.at(-1)[1]).toBe("x-client-info");
  });
});

describe("an emailed sign-in link", () => {
  const invite = "i".repeat(43);
  const ticket = `t1.${"a".repeat(16)}.${"b".repeat(24)}`;
  it("is taken only whole, from our own site, with exactly one key of its own kind", () => {
    expect(parseEmailedAuthLink(emailedAuthLink("https://app.unionground.test", "invitation", invite))).toEqual({ kind: "invitation", token: invite });
    expect(parseEmailedAuthLink(emailedAuthLink("https://app.unionground.test", "passwordReset", ticket))).toEqual({ kind: "passwordReset", token: ticket });
    for (const link of [null, 7, "", "not a link", `http://app.unionground.test/app/invite#invite=${invite}`, `https://unionground.invalid/app/invite#invite=${invite}`, `https://app.unionground.test.attacker.example/app/invite#invite=${invite}`, `https://www.app.unionground.test/app/invite#invite=${invite}`,
      `https://app.unionground.test:8443/app/invite#invite=${invite}`, `https://me@unionground.test/app/invite#invite=${invite}`, `https://:pw@unionground.test/app/invite#invite=${invite}`, `https://app.unionground.test/app/invite?x=1#invite=${invite}`,
      `https://app.unionground.test/app/other#invite=${invite}`, `https://app.unionground.test/app/invite#token=${ticket}`, `https://app.unionground.test/app/reset-password#invite=${invite}`, `https://app.unionground.test/app/invite#invite=${invite}&next=1`,
      `https://app.unionground.test/app/invite#invite=${invite}&invite=${invite}`, `https://app.unionground.test/app/invite#invite=${invite}x`, `https://app.unionground.test/app/invite#invite=x${invite}`, `https://app.unionground.test/app/invite#invite=`, "https://app.unionground.test/app/invite",
      `https://app.unionground.test/app/reset-password#token=x${ticket}`, `https://app.unionground.test/app/reset-password#token=${ticket}.x`, `https://app.unionground.test/app/reset-password#token=${ticket}${"b".repeat(489)}`,
      `https://app.unionground.test/app/invite#invite=${invite}\n`, `https://app.unionground.test/app/in\u007fvite#invite=${invite}`, `https://app.unionground.test/app/invite#invite=${invite}${" ".repeat(4096)}`]) expect(parseEmailedAuthLink(link), String(link).slice(0, 90)).toBeNull();
    expect(() => emailedAuthLink("https://app.unionground.test", "other", invite)).toThrow("Unknown email link kind");
  });
});

describe("signing out", () => {
  const whole = { expectedUserID: ANA, capturedSession: ana, capturedRpcClient: { rpc: vi.fn() }, compareAndClearLocalSession: vi.fn(), onLocalSessionCleared: vi.fn() };
  it("starts only with a known person, their own whole sign-in and the means to end it", async () => {
    for (const [change, words] of [
      [{ scope: "everything" }, "Invalid sign-out scope."], [{ expectedUserID: undefined }, "Authenticated account identity is unavailable."], [{ expectedUserID: `x${ANA}` }, "Authenticated account identity is unavailable."], [{ expectedUserID: `${ANA}x` }, "Authenticated account identity is unavailable."],
      [{ capturedSession: signIn(BEN, AGAIN) }, "The captured authenticated session is unavailable."], [{ capturedSession: { ...ana, access_token: "" } }, "The captured authenticated session is unavailable."], [{ capturedSession: { ...ana, access_token: 1 } }, "The captured authenticated session is unavailable."],
      [{ capturedSession: { ...ana, refresh_token: "" } }, "The captured authenticated session is unavailable."], [{ capturedSession: { ...ana, refresh_token: null } }, "The captured authenticated session is unavailable."], [{ capturedSession: null }, "The captured authenticated session is unavailable."],
      [{ capturedRpcClient: null }, "The captured authenticated client is unavailable."], [{ compareAndClearLocalSession: null }, "Exact local session cleanup is unavailable."], [{ onLocalSessionCleared: null }, "Exact local session cleanup is unavailable."],
      [{ isCurrent: () => false }, "The authenticated account changed during sign-out."], [{ isCurrent: null }, "The authenticated account changed during sign-out."],
    ]) await expect(signOutSafely({}, { ...whole, ...change }), JSON.stringify(change)).rejects.toThrow(words);
    expect(whole.capturedRpcClient.rpc).not.toHaveBeenCalled();
    expect(whole.compareAndClearLocalSession).not.toHaveBeenCalled();
  });
  it("says the truth about notices that may still reach this browser", async () => {
    const worker = (subscription) => ({ getRegistration: async () => ({ pushManager: { getSubscription: async () => subscription } }) });
    expect(await inspectAndRemoveBrowserPush(null)).toEqual({ browserRemoved: false, noSubscription: true, browserVerified: true });
    expect(await inspectAndRemoveBrowserPush(worker(null))).toEqual({ browserRemoved: false, noSubscription: true, browserVerified: true });
    for (const [unsubscribe, browserRemoved] of [[async () => true, true], [async () => false, false], [async () => { throw new Error("x"); }, false]]) expect(await inspectAndRemoveBrowserPush(worker({ endpoint: "e", unsubscribe }))).toEqual({ browserRemoved, noSubscription: false, browserVerified: true });
    expect(await inspectAndRemoveBrowserPush({ getRegistration: async () => { throw new Error("x"); } })).toEqual({ browserRemoved: false, noSubscription: false, browserVerified: false });
    const unsubscribe = vi.fn(async () => true);
    let asked = 0;
    await inspectAndRemoveBrowserPush(worker({ endpoint: "e", unsubscribe }), () => (asked += 1) < 3).catch(() => {});
    expect(unsubscribe).not.toHaveBeenCalled();
    await expect(inspectAndRemoveBrowserPush(null, () => false)).rejects.toThrow("changed during sign-out");
  });
});

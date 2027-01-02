// @vitest-environment node
//
// How somebody comes into a union or gets an office in it: an invitation, a
// claim of an organization, an open sign-up, an outside service's key, and the
// removal of an office. Each case takes one part of the proof away and expects
// that nobody gets in on the rest.
import { createCipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import customerApi from "../api/customer-api.js";
import {
  activateStagedAuthUserPassword,
  deskInvitationNames,
  invitationEmail,
  invitationOwnedGeneratedUser,
  invitationOwnedPasswordUser,
  invitationRuntimeConfig,
  stageAuthUserPassword,
  validGeneratedLink,
} from "../api/_lib/memberInvitations.js";
import { mintSignupToken, normalizeEmail, readSignupToken, signupKeys, turnstileVerdict } from "../api/_lib/openSignup.js";
import { directoryRoleApi } from "../src/lib/directoryRoleApi.js";
import { pinnedFormTemplate, registryTemplateScope, rememberTemplateScopeAbsent, templateMatchesForm, templateScopeKnownAbsent } from "../src/lib/formTemplateScope.js";

// This edition trusts no portal and pins no SAMPLE project, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));
vi.mock("../src/lib/sampleBackend.js", async (importOriginal) =>
  (await import("./helpers/b00-pinned-sample-backend.js")).pinnedSampleBackendModule(await importOriginal()));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project"));

const DB = "https://project.supabase.co";
const ORIGIN = "https://app.unionground.test";
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function answers(replies) {
  const calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url, init = {}) => {
    const path = String(url).replace(DB, "").split("?")[0];
    calls.push([path, init.body ? JSON.parse(init.body) : null, init.method]);
    const reply = replies[path];
    if (reply instanceof Error) throw reply;
    return reply instanceof Response ? reply.clone() : Response.json(typeof reply === "function" ? reply(calls.at(-1)[1]) : reply ?? null);
  }));
  return calls;
}
async function call(route, { method = "POST", headers = {}, body, url = "/api/x" } = {}) {
  const out = { headers: {} };
  await route({ method, url, headers: { host: "app.unionground.test", origin: ORIGIN, ...headers }, body }, {
    status(code) { out.code = code; return this; }, setHeader(name, value) { out.headers[name] = value; return this; }, end(text) { out.body = text ? JSON.parse(text) : null; },
  });
  return out;
}

describe("the account an invitation made", () => {
  const invitation = { invitationId: randomUUID(), normalizedEmail: "new@example.org", chapterId: "north" };
  const user = (more = {}) => ({ id: randomUUID(), email: "New@Example.org", user_metadata: { union_base_invitation_id: invitation.invitationId, chapter_id: "north" }, app_metadata: { union_ground_provisioning: "pending" }, ...more });
  const strangers = [
    ["no number", { id: undefined }], ["a longer number", { id: `${randomUUID()}0` }], ["words before the number", { id: `x${randomUUID()}` }], ["another address", { email: "other@example.org" }], ["no address", { email: undefined }],
    ["another invitation", { user_metadata: { union_base_invitation_id: randomUUID(), chapter_id: "north" } }], ["another campaign", { user_metadata: { union_base_invitation_id: invitation.invitationId, chapter_id: "south" } }], ["no word of an invitation", { user_metadata: undefined }],
  ];

  it("is the invited person's own", () => {
    expect(invitationOwnedGeneratedUser({ user: user() }, invitation)).toBe(true);
    expect(invitationOwnedPasswordUser({ user: user() }, invitation)).toBe(true);
    expect(invitationOwnedPasswordUser(user(), invitation)).toBe(true);
  });

  it.each(strangers)("is nobody's with %s", (_, more) => {
    expect(invitationOwnedGeneratedUser({ user: user(more) }, invitation)).toBe(false);
    expect(invitationOwnedPasswordUser({ user: user(more) }, invitation)).toBe(false);
  });

  it("is not taken over when it is already in use", () => {
    for (const app_metadata of [{ union_ground_provisioning: "active" }, {}, undefined]) expect(invitationOwnedPasswordUser(user({ app_metadata }), invitation)).toBe(false);
    expect(invitationOwnedGeneratedUser(null, invitation)).toBe(false);
  });

  it("is opened only by a link of our own sign-in service", () => {
    const link = (action_link, more) => validGeneratedLink({ action_link, user: user(more) }, DB, invitation);
    expect(link(`${DB}/auth/v1/verify?token=t`)).toBe(true);
    for (const wrong of ["https://project.supabase.co.attacker.example/auth/v1/verify", "http://project.supabase.co/auth/v1/verify", `${DB}/auth/v1/authorize`, `${DB}/`, "no address", undefined]) expect(link(wrong), String(wrong)).toBe(false);
    expect(link(`${DB}/auth/v1/verify?token=t`, { email: "other@example.org" })).toBe(false);
  });
});

describe("a password that is set for somebody", () => {
  const person = { id: randomUUID(), app_metadata: { provider: "email", kept: "yes" } };
  const path = `/auth/v1/admin/users/${person.id}`;

  it("stays locked until the letter is out, and only then opens", async () => {
    const calls = answers({ [path]: { id: person.id } });
    expect(await stageAuthUserPassword(DB, "server", person, "made-up password", "op1")).toEqual({ id: person.id });
    expect(calls[0]).toEqual([path, expect.objectContaining({ password: "made-up password", ban_duration: "876000h", app_metadata: { provider: "email", kept: "yes", union_ground_provisioning: "active", union_ground_password_reissue_operation_id: "op1", member_signin_recovery_operation_id: "op1" } }), "PUT"]);
    expect(await activateStagedAuthUserPassword(DB, "server", person, "op1")).toEqual({ id: person.id });
    expect(calls[1]).toEqual([path, { ban_duration: "none", app_metadata: { provider: "email", kept: "yes", union_ground_provisioning: "active", union_ground_password_reissue_operation_id: "op1", member_signin_recovery_operation_id: null } }, "PUT"]);
  });

  it("is not called set when the service refused or answered no account", async () => {
    for (const reply of [new Response("{\"id\":\"x\"}", { status: 500 }), new Response("{\"id\":\"x\"}", { status: 403 }), new Response("no json")]) {
      answers({ [path]: reply });
      expect(await stageAuthUserPassword(DB, "server", person, "p", "op1")).toBeNull();
      expect(await activateStagedAuthUserPassword(DB, "server", person, "op1")).toBeNull();
    }
  });
});

describe("the letter that invites", () => {
  const names = async (row) => { answers({ "/auth/v1/user": { id: randomUUID() }, "/rest/v1/member_profiles": row }); return deskInvitationNames(DB, "public", "caller"); };
  const profile = (name, full_name) => [{ full_name, chapters: { organizations: { name } } }];

  it("names the union and the person, never an address or a hidden sign", async () => {
    expect(await names(profile("Local 12", "Ana Fictional"))).toEqual({ organization: "Local 12", inviter: "Ana Fictional", source: "administrator" });
    for (const bad of ["ana@example.org", "Ana\nBcc: x", "Ana\u007f", "", " ", "x".repeat(161), 7]) expect((await names(profile("Local 12", bad))).inviter, JSON.stringify(bad)).toBeNull();
    for (const bad of ["", "Local\u0000", "x".repeat(161), null]) await expect(names(profile(bad, "Ana"))).rejects.toThrow("invitation-names-unavailable");
  });

  it("is not written on a refused or an unclear answer", async () => {
    for (const row of [[], [...profile("Local 12", "Ana"), ...profile("Local 13", "Ben")], new Response(JSON.stringify(profile("Local 12", "Ana")), { status: 403 })]) await expect(names(row)).rejects.toThrow("invitation-names-unavailable");
  });

  it("says who asked for it in the words that fit the way it came", () => {
    const text = (more) => invitationEmail("en", "https://app.unionground.test/i#t", ORIGIN, { organization: "Local 12", ...more }).text;
    expect(text({ source: "founder", partnerChapter: "North campaign", partnerOffer: "shared hall" })).toMatch(/North campaign[\s\S]*shared hall/);
    expect(text({ source: "founder", partnerChapter: "North campaign", partnerOffer: "write to a@example.org" })).toContain("a@example.org");
    expect(text({ source: "administrator", partnerChapter: "North campaign" })).not.toContain("North campaign");
    expect(text({ source: "founder", partnerChapter: "x@example.org", partnerOffer: "shared hall" })).not.toMatch(/x@example|shared hall/);
  });
});

describe("the demo's trial invitations", () => {
  const backend = { surface: "demo", url: "https://psgfictionalsample.supabase.co", publishableKey: "demo-public", serviceRoleKey: "demo-server" };
  const env = (more = {}) => ({
    SAMPLE_INVITATION_PROOF_ENABLED: "true", SAMPLE_INVITATION_APP_ORIGIN: "https://unionground.invalid", SAMPLE_INVITATION_PROOF_EXPIRES_AT: new Date(Date.now() + 3_600_000).toISOString(), SAMPLE_INVITATION_RESEND_API_KEY: "demo-mail", SAMPLE_INVITATION_NOTIFY_FROM_ADDRESS: "Demo <demo@example.org>",
    SAMPLE_INVITATION_RATE_LIMIT_SECRET: "d".repeat(32), SAMPLE_INVITATION_ALLOWED_EMAILS: "one@example.org, Two@example.org", VITE_SUPABASE_PUBLISHABLE_KEY: "public", SUPABASE_SERVICE_ROLE_KEY: "server", RESEND_API_KEY: "mail", NOTIFY_FROM_ADDRESS: "Real <real@example.org>", INVITATION_RATE_LIMIT_SECRET: "r".repeat(32), ...more,
  });
  const read = (more, headers = {}) => invitationRuntimeConfig({ headers: { host: "unionground.invalid", origin: "https://unionground.invalid", ...headers } }, { ...backend, ...more?.backend }, env(more?.env));

  const [ENDED, TOO_LATE] = [-1000, 90_000_000].map((from) => new Date(Date.now() + from).toISOString());
  it.each([
    ["the switch off", { SAMPLE_INVITATION_PROOF_ENABLED: "yes" }], ["no end", { SAMPLE_INVITATION_PROOF_EXPIRES_AT: "" }], ["an end in the past", { SAMPLE_INVITATION_PROOF_EXPIRES_AT: ENDED }], ["an end after more than a day", { SAMPLE_INVITATION_PROOF_EXPIRES_AT: TOO_LATE }],
    ["the real site's public key", { VITE_SUPABASE_PUBLISHABLE_KEY: "demo-public" }], ["the real site's server key", { SUPABASE_SERVICE_ROLE_KEY: " demo-server " }], ["the real site's mail key", { RESEND_API_KEY: "demo-mail" }], ["the real site's sender", { NOTIFY_FROM_ADDRESS: "DEMO@example.org" }], ["the real site's limit secret", { INVITATION_RATE_LIMIT_SECRET: "d".repeat(32) }],
    ["a short limit secret", { SAMPLE_INVITATION_RATE_LIMIT_SECRET: "d".repeat(31) }], ["a key with a space", { SAMPLE_INVITATION_RESEND_API_KEY: " demo-mail" }], ["no key", { SAMPLE_INVITATION_RESEND_API_KEY: undefined }], ["two senders", { SAMPLE_INVITATION_NOTIFY_FROM_ADDRESS: "demo@example.org, other@example.org" }],
    ["six people", { SAMPLE_INVITATION_ALLOWED_EMAILS: Array.from({ length: 6 }, (_, index) => `p${index}@example.org`).join(",") }], ["everybody of a place", { SAMPLE_INVITATION_ALLOWED_EMAILS: "one@example.org,*@example.org" }], ["one address that is none", { SAMPLE_INVITATION_ALLOWED_EMAILS: "one@example.org,two" }], ["nobody", { SAMPLE_INVITATION_ALLOWED_EMAILS: "" }], ["an address without end", { SAMPLE_INVITATION_ALLOWED_EMAILS: `one@example.org,${"x".repeat(250)}@example.org` }],
  ])("do not run with %s", (_, more) => expect(read({ env: more })).toBeNull());

  it("do not run at another address or on another database", () => {
    expect([read({}, { host: "app.unionground.test" }), read({}, { origin: "https://attacker.example" }), read({ backend: { url: DB } })]).toEqual([null, null, null]);
  });
});

describe("a link of the open sign-up", () => {
  const keys = signupKeys("k".repeat(40));
  const now = Date.UTC(2026, 11, 24, 12);
  const mint = (more = {}) => mintSignupToken(keys, { email: "new@example.org", locale: "en", termsVersion: "v1", residenceState: "MA", ...more }, now);
  // The same sealed form around any content, to see which contents count.
  const seal = (content, iv = randomBytes(12)) => {
    const cipher = createCipheriv("aes-256-gcm", keys.token, iv);
    return `v1.${iv.toString("base64url")}.${Buffer.concat([cipher.update(JSON.stringify(content), "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url")}`;
  };
  const seconds = Math.floor(now / 1000);
  const content = { e: "new@example.org", x: seconds + 60, l: "en", t: "v1", s: "MA", a: seconds - 5 };

  it("opens for its address, its time and its key", () => {
    expect(readSignupToken(keys, mint(), now)).toMatchObject({ email: "new@example.org", termsVersion: "v1", residenceState: "MA" });
    expect(readSignupToken(keys, seal(content), now)).not.toBeNull();
    expect(readSignupToken(keys, mint(), now + 31 * 60_000)).toBeNull();
    expect(readSignupToken(signupKeys("o".repeat(40)), mint(), now)).toBeNull();
    expect(readSignupToken(null, mint(), now)).toBeNull();
    for (const wrong of [`${mint()} `, `x${mint()}`, mint().replace("v1.", "v2."), mint().slice(0, -2), "", null]) expect(readSignupToken(keys, wrong, now)).toBeNull();
  });

  it.each([["an address in other letters", { e: "New@example.org" }], ["no address", { e: undefined }], ["no end", { x: undefined }], ["an end in words", { x: String(seconds + 60) }], ["no oath on the age", { a: undefined }], ["an oath at the beginning of time", { a: 0 }], ["an oath in words", { a: "yes" }], ["no state", { s: "" }], ["an unknown state", { s: "ZZ" }]])("does not open with %s", (_, more) => {
    expect(readSignupToken(keys, seal({ ...content, ...more }), now)).toBeNull();
  });

  it("knows one address in one writing, and no text around it", () => {
    expect(normalizeEmail(" New@Example.org ")).toBe("new@example.org");
    for (const wrong of ["a b@example.org", "new@example.org x", "new@example", "@example.org", `${"x".repeat(250)}@example.org`, null]) expect(normalizeEmail(wrong)).toBe("");
    for (const wrong of ["short", undefined, `Replace-With-${"x".repeat(40)}`]) expect(signupKeys(wrong)).toBeNull();
  });

  it("needs a visitor whom the check let through, for this page", async () => {
    const ask = (answer, { token = "t", ip = "203.0.113.7" } = {}) => { const fetcher = vi.fn(async () => { if (answer instanceof Error) throw answer; return answer instanceof Response ? answer : Response.json(answer); }); return turnstileVerdict("secret", token, ip, fetcher).then((verdict) => [verdict, fetcher.mock.calls[0]?.[1].body]); };
    const good = { success: true, hostname: "app.unionground.test", action: "open-signup" };
    expect(await ask(good)).toEqual(["pass", "secret=secret&response=t&remoteip=203.0.113.7"]);
    expect((await ask(good, { ip: "" }))[1]).toBe("secret=secret&response=t");
    for (const wrong of [{ ...good, hostname: "attacker.example" }, { ...good, action: "other" }, { ...good, hostname: undefined }, { success: false }]) expect((await ask(wrong))[0]).toBe("fail");
    for (const wrong of [new Error("down"), new Response("{\"success\":true}", { status: 500 }), new Response("no json"), [], "yes", null, { success: "true" }]) expect((await ask(wrong))[0]).toBe("unavailable");
    expect(await ask(good, { token: "" })).toEqual(["fail", undefined]);
    expect(await ask(good, { token: "t".repeat(2049) })).toEqual(["fail", undefined]);
  });
});

describe("an outside service's key", () => {
  const KEY = `ug_live_${"0a".repeat(24)}`;
  const RPC = "/rest/v1/rpc/authenticate_integration_api_key";
  beforeEach(() => { vi.stubEnv("VITE_SUPABASE_URL", DB); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "server"); });
  const ask = (key, reply, method = "GET") => { const calls = answers({ [RPC]: reply }); return call(customerApi, { method, headers: { authorization: `Bearer ${key}` } }).then((out) => ({ ...out, calls })); };

  it("gives the union it belongs to, and is sent on only as its hash", async () => {
    const { code, body, headers, calls } = await ask(KEY, { organizationId: "o1", keyId: "k1", secret: "never" });
    expect([code, body, headers["Cache-Control"]]).toEqual([200, { ok: true, organizationId: "o1", keyId: "k1", capabilities: ["organization_identity"] }, "no-store"]);
    expect(calls).toEqual([[RPC, { p_key_hash: createHash("sha256").update(KEY).digest("hex") }, "POST"]]);
    expect(await ask(KEY, { organizationId: "o1" }, "HEAD")).toMatchObject({ code: 204, body: null });
  });

  it("gives nothing when it is unknown, misshapen or cannot be checked", async () => {
    for (const reply of [null, {}, { keyId: "k1" }]) expect(await ask(KEY, reply)).toMatchObject({ code: 401, body: { ok: false } });
    for (const wrong of [`${KEY}0`, `x${KEY}`, KEY.replace("live", "test"), "ug_live_"]) expect(await ask(wrong, { organizationId: "o1" })).toMatchObject({ code: 401, body: { ok: false }, calls: [] });
    expect(await ask(KEY, new Error("down"))).toMatchObject({ code: 503, body: { ok: false } });
    expect((await ask(KEY, { organizationId: "o1" }, "POST")).code).toBe(405);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(await ask(KEY, { organizationId: "o1" })).toMatchObject({ code: 503, body: { ok: false }, calls: [] });
  });
});

describe("an office that is taken away in the directory", () => {
  const gone = { changed: true, enabled: false, userId: "u1", role: "steward", organizationId: "o1" };
  const remove = (reply) => directoryRoleApi({ rpc: async () => reply }).removeRosterRole("u1", "steward", "f1", "o1");

  it("counts as gone only when the answer names this person, this office and this union", async () => {
    expect(await remove({ data: gone })).toEqual(gone);
    for (const more of [{ changed: false }, { changed: undefined }, { enabled: true }, { enabled: undefined }, { userId: "u2" }, { role: "admin" }, { organizationId: "o2" }]) await expect(remove({ data: { ...gone, ...more } }), JSON.stringify(more)).rejects.toThrow("Unconfirmed roster removal");
    await expect(remove({ data: null })).rejects.toThrow("Missing directory response");
    await expect(remove({ data: gone, error: { code: "42501", message: "no" }, status: 403 })).rejects.toMatchObject({ code: "42501" });
  });
});

describe("the template of a filed form", () => {
  const template = (more = {}) => ({ key: "leave", version: 2, organization_id: "o1", ...more });
  const form = (more = {}) => ({ templateKey: "leave", templateVersion: 2, templateScope: "o1", ...more });

  it("is the one of the same union, key and version, or none", () => {
    expect(templateMatchesForm(template(), form())).toBe(true);
    for (const [one, two] of [[template({ key: "other" }), form()], [template({ version: 1 }), form()], [template({ organization_id: "o2" }), form()], [template({ organization_id: null }), form()], [{ key: "leave", version: 2 }, form()], [null, form()], [template(), null]]) expect(templateMatchesForm(one, two)).toBe(false);
    expect(templateMatchesForm(template({ organization_id: null }), form({ templateScope: "platform" }))).toBe(true);
    const others = [template({ organization_id: "o2" }), template({ key: "other" })];
    expect(pinnedFormTemplate(form(), others, [template({ organization_id: "o2" })], () => "built in")).toBeNull();
    expect(pinnedFormTemplate(form({ templateScope: null, templateVersion: 9 }), [], [template({ key: "other" }), template({ version: 3 })])).toMatchObject({ key: "leave", version: 3 });
    for (const [row, scope] of [[{ scope: "o1" }, "o1"], [{ template_scope: "o2" }, "o2"], [{ scope: "", organization_id: "o3" }, "o3"], [{ organization_id: "" }, "platform"], [{}, null], ["o1", null], [null, null]]) expect(registryTemplateScope(row)).toBe(scope);
  });

  it("remembers a server without scopes for that server only", () => {
    const [old, current] = [{}, {}];
    rememberTemplateScopeAbsent(old);
    for (const nothing of [null, undefined, "text"]) expect(() => rememberTemplateScopeAbsent(nothing)).not.toThrow();
    expect([templateScopeKnownAbsent(old), templateScopeKnownAbsent(current), templateScopeKnownAbsent(null), templateScopeKnownAbsent("text")]).toEqual([true, false, false, false]);
  });
});

// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import jsQR from "jsqr";
import sharp from "sharp";
import handler from "../api/admin-invitations.js";
import { PORTAL_HOST, PORTAL_ORIGIN, SAMPLE_HOST, SUPABASE_ORIGIN } from "./helpers/fictional-provider.js";
import { deskInvitationNames } from "../api/_lib/memberInvitations.js";
import { DENIED_SAMPLE_REF, deniedSupabaseOrigin } from "./helpers/denied-identity-fixtures.js";
import { captureServerFailure } from "../api/_lib/observability.js";
import { invitationUrl } from "../api/_lib/memberInvitations.js";

vi.mock("@vercel/functions", () => ({ waitUntil: (pending) => { afterAnswer.push(pending); } }));
vi.mock("../src/lib/languages.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, isShippedLanguage: (code) => actual.isShippedLanguage(code) || (languageFixture.extra !== undefined && code === languageFixture.extra) };
});
vi.mock("../api/_lib/observability.js", async (importOriginal) => ({
  ...await importOriginal(), captureServerFailure: vi.fn(() => false),
}));

const afterAnswer = vi.hoisted(() => []);
const settleAfterAnswer = () => Promise.all(afterAnswer.splice(0));

const languageFixture = vi.hoisted(() => ({ extra: undefined }));

vi.mock("../api/_lib/memberInvitations.js", async (importOriginal) => {
  const actual = await importOriginal();
  // invitationUrl is the real one unless a test makes it throw.
  return { ...actual, deskInvitationNames: vi.fn(), invitationUrl: vi.fn(actual.invitationUrl) };
});

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());
vi.mock("../src/lib/emailLinkHosts.js", async () => (await import("./helpers/fictional-provider.js")).emailLinkHostsModule());

const SUPABASE = SUPABASE_ORIGIN;
const UUID = "10000000-0000-4000-8000-000000000001";

function response(payload, status = 200) {
  const body = payload === null ? "" : JSON.stringify(payload);
  return { ok: status >= 200 && status < 300, status, text: async () => body, json: async () => JSON.parse(body) };
}

function recorder() {
  const out = { status: 0, headers: {}, body: null };
  return {
    out,
    status(code) { out.status = code; return this; },
    setHeader(name, value) { out.headers[name] = value; },
    end(body) { out.body = JSON.parse(body); },
  };
}

function request(body, token = "member-token") {
  return {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body,
  };
}

async function run(req) {
  const res = recorder();
  await handler(req, res);
  return res.out;
}

beforeEach(() => {
  vi.mocked(deskInvitationNames).mockResolvedValue({
    organization: "Example Workers", inviter: "Alex Rivera", source: "administrator",
  });
  vi.stubEnv("VITE_SUPABASE_URL", SUPABASE);
  vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "psgfictionalproject");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "server-secret-key");
  vi.stubEnv("RESEND_API_KEY", "resend-key");
  vi.stubEnv("NOTIFY_FROM_ADDRESS", `Union Ground <alerts@${PORTAL_HOST}>`);
  vi.stubEnv("INVITATION_APP_ORIGIN", PORTAL_ORIGIN);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("admin invitation endpoint", () => {
  it("rejects non-POST and missing caller tokens before any provider call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await run({ method: "GET", headers: {}, body: {} })).status).toBe(405);
    expect((await run(request({ action: "create" }, null))).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reserves with the caller token, emails a fragment secret, and records delivery", async () => {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      calls.push({ url: String(url), init, body: init?.body ? JSON.parse(init.body) : null });
      if (String(url).includes("create_member_invitation")) {
        return response({ accepted: true, send: true, invitationId: UUID, deliveryVersion: 1, expiresAt: "2026-08-12T19:15:00Z" });
      }
      if (String(url) === "https://api.resend.com/emails") return response({ id: "mail-1" });
      if (String(url).includes("record_member_invitation_delivery")) return response({ recorded: true });
      throw new Error(`unexpected ${url}`);
    }));

    const out = await run(request({
      action: "create", email: " New.Member@Example.com ", fullName: "New Member",
      chapterId: "wor", initialRole: "", locale: "es",
    }));

    expect(out.status).toBe(202);
    expect(out.body).toEqual({ accepted: true });
    expect(calls.map((call) => call.url)).toEqual([
      `${SUPABASE}/rest/v1/rpc/create_member_invitation`,
      "https://api.resend.com/emails",
      `${SUPABASE}/rest/v1/rpc/record_member_invitation_delivery`,
    ]);
    expect(calls[0].init.headers).toMatchObject({ apikey: "publishable-key", Authorization: "Bearer member-token" });
    expect(calls[0].body).toMatchObject({
      p_email: "new.member@example.com", p_full_name: "New Member", p_chapter_id: "wor",
      p_initial_role: null, p_locale: "es",
    });
    expect(calls[0].body.p_token_hash).toMatch(/^[0-9a-f]{64}$/);

    const message = calls[1].body;
    expect(deskInvitationNames).toHaveBeenCalledWith(SUPABASE, "publishable-key", "member-token");
    expect(message.subject).toContain("Example Workers");
    for (const body of [message.text, message.html]) {
      expect(body).toContain("Example Workers");
      expect(body).toContain("Alex Rivera");
      expect(body).toContain("contraseña de acceso en otro correo");
    }
    expect(message.to).toEqual(["new.member@example.com"]);
    expect(message.subject).toMatch(/Union Ground/i);
    expect(message.text).toContain(`${PORTAL_ORIGIN}/app/invite#invite=`);
    expect(message.html).toContain(`${PORTAL_ORIGIN}/app/invite#invite=`);
    expect(message.text).not.toContain("?invite=");
    const inviteUrl = message.text.match(new RegExp(`${PORTAL_ORIGIN.replaceAll(".", "\\.").replaceAll("/", "\\/")}\\/app\\/invite#invite=[A-Za-z0-9_-]+`))[0];
    const secret = new URL(inviteUrl).hash.slice("#invite=".length);
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(calls[0].body)).not.toContain(secret);
    expect(JSON.stringify(calls[2].body)).not.toContain(secret);
    expect(calls[1].init.headers["Idempotency-Key"]).toBe(`sg-invite-${UUID}-1`);
    expect(calls[2].body).toEqual({ p_invitation_id: UUID, p_delivery_version: 1, p_outcome: "sent" });

    // The "Get Union Ground" block: the website and /get-app links, and an inline
    // QR code that opens the public /get-app page — never the private link.
    expect(message.text).toContain(`Sitio web: ${PORTAL_ORIGIN}/`);
    expect(message.text).toContain(`En tu teléfono: ${PORTAL_ORIGIN}/get-app`);
    expect(message.html).toContain('src="cid:union-ground-app-qr"');
    expect(message.attachments).toHaveLength(1);
    const [qr] = message.attachments;
    expect(qr).toMatchObject({ filename: "union-ground-app.png", content_id: "union-ground-app-qr" });
    const { data, info } = await sharp(Buffer.from(qr.content, "base64")).ensureAlpha().raw()
      .toBuffer({ resolveWithObject: true });
    expect(jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data).toBe(`${PORTAL_ORIGIN}/get-app`);
    expect(qr.content).not.toContain(secret);
  });

  it("returns the same accepted shape for existing identities and live duplicates", async () => {
    const fetchMock = vi.fn(async () => response({ accepted: true, send: false }));
    vi.stubGlobal("fetch", fetchMock);
    const out = await run(request({
      action: "create", email: "member@example.com", fullName: "Member Name",
      chapterId: "wor", initialRole: null, locale: "en",
    }));
    expect(out.status).toBe(202);
    expect(out.body).toEqual({ accepted: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // BUG-UG-ADMIN-INVITATIONS-503-THEN-202-20261003: during the
  // October 3 apply window the create RPC timed out twice and then succeeded.
  // A failed create sends no email, and the retry that follows a send the
  // server already holds answers accepted without a second email.
  it("sends nothing when the create times out, and a retry after a held send sends nothing again", async () => {
    const timedOut = vi.fn(async () => response({ code: "57014", message: "canceling statement due to statement timeout" }, 500));
    vi.stubGlobal("fetch", timedOut);
    const fields = { action: "create", email: "keisha@example.org", fullName: "Keisha Monroe", chapterId: "wor", initialRole: null, locale: "en" };
    const first = await run(request(fields));
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: "service-unavailable" });
    expect(timedOut).toHaveBeenCalledTimes(1);
    expect(timedOut.mock.calls.some(([url]) => String(url).includes("resend.com"))).toBe(false);

    const held = vi.fn(async () => response({ accepted: true, send: false }));
    vi.stubGlobal("fetch", held);
    const retry = await run(request(fields));
    expect(retry.status).toBe(202);
    expect(retry.body).toEqual({ accepted: true });
    expect(held).toHaveBeenCalledTimes(1);
  });

  // An administrator may invite someone
  // as an Organizer. Admin is still never a starting hat.
  it("passes the Organizer hat through as starting access and still refuses admin", async () => {
    const held = vi.fn(async () => response({ accepted: true, send: false }));
    vi.stubGlobal("fetch", held);
    const fields = { action: "create", email: "organizer@example.org", fullName: "Rosa Organizer", chapterId: "wor", locale: "en" };
    const organizer = await run(request({ ...fields, initialRole: "organizer" }));
    expect(organizer.status).toBe(202);
    expect(JSON.parse(held.mock.calls[0][1].body)).toMatchObject({ p_initial_role: "organizer" });

    const refused = vi.fn();
    vi.stubGlobal("fetch", refused);
    const admin = await run(request({ ...fields, initialRole: "admin" }));
    expect(admin).toMatchObject({ status: 400, body: { error: "invalid-request" } });
    expect(refused).not.toHaveBeenCalled();
  });

  it("flattens admin, MFA, and chapter denials before touching Resend", async () => {
    const fetchMock = vi.fn(async () => response({ message: "foreign chapter" }, 403));
    vi.stubGlobal("fetch", fetchMock);
    const out = await run(request({
      action: "create", email: "member@example.com", fullName: "Member Name",
      chapterId: "foreign", initialRole: null, locale: "en",
    }));
    expect(out.status).toBe(403);
    expect(out.body).toEqual({ error: "not-permitted" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("records a provider failure without echoing provider or recipient detail", async () => {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
      if (String(url).includes("create_member_invitation")) {
        return response({ accepted: true, send: true, invitationId: UUID, deliveryVersion: 1 });
      }
      if (String(url) === "https://api.resend.com/emails") {
        return response({ message: "SMTP rejected private@example.com with provider-secret" }, 503);
      }
      if (String(url).includes("record_member_invitation_delivery")) return response({ recorded: true });
      throw new Error(`unexpected ${url}`);
    }));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await run(request({
      action: "create", email: "private@example.com", fullName: "Private Member",
      chapterId: "wor", initialRole: null, locale: "en",
    }));
    expect(out.status).toBe(502);
    expect(out.body).toEqual({ error: "delivery-unavailable" });
    expect(calls.at(-1).body.p_outcome).toBe("failed");
    expect(JSON.stringify(out)).not.toContain("private@example.com");
    expect(JSON.stringify(out)).not.toContain("provider-secret");
    expect(logged).not.toHaveBeenCalled();
  });

  it("rotates and sends a resend using only the same-chapter RPC result", async () => {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      calls.push({ url: String(url), init, body: init?.body ? JSON.parse(init.body) : null });
      if (String(url).includes("resend_member_invitation")) return response({
        accepted: true, send: true, invitationId: UUID, deliveryVersion: 2,
        normalizedEmail: "member@example.com", fullName: "Member Name", locale: "en",
      });
      if (String(url) === "https://api.resend.com/emails") return response({ id: "mail-2" });
      if (String(url).includes("record_member_invitation_delivery")) return response({ recorded: true });
      throw new Error(`unexpected ${url}`);
    }));
    const out = await run(request({ action: "resend", invitationId: UUID }));
    expect(out.status).toBe(202);
    expect(out.body).toEqual({ accepted: true });
    expect(calls[0].body.p_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(calls[1].init.headers["Idempotency-Key"]).toBe(`sg-invite-${UUID}-2`);
    expect(calls[1].body.to).toEqual(["member@example.com"]);
  });

  it("revokes through the caller-bound RPC and never touches email/Auth providers", async () => {
    const fetchMock = vi.fn(async () => response({ accepted: true, revoked: true }));
    vi.stubGlobal("fetch", fetchMock);
    const out = await run(request({ action: "revoke", invitationId: UUID }));
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ accepted: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("revoke_member_invitation");
  });

  it("keeps revocation available when the outbound email provider is not configured", async () => {
    vi.stubEnv("RESEND_API_KEY", undefined);
    vi.stubEnv("NOTIFY_FROM_ADDRESS", undefined);
    const fetchMock = vi.fn(async () => response({ accepted: true, revoked: true }));
    vi.stubGlobal("fetch", fetchMock);
    const out = await run(request({ action: "revoke", invitationId: UUID }));
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ accepted: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  function sampleRequest(body, token = "member-token") {
    return { method: "POST", headers: { host: SAMPLE_HOST, authorization: `Bearer ${token}` }, body };
  }

  it("refuses every invitation action on the SAMPLE surface and never touches a provider", async () => {
    // A fully-configured SAMPLE backend (and even production email env present)
    // must not open any invitation path: invitations are production-only, so
    // the SAMPLE surface can never send through the production Resend account
    // or mint an accept link.
    vi.stubEnv("SAMPLE_SUPABASE_URL", deniedSupabaseOrigin(DENIED_SAMPLE_REF));
    vi.stubEnv("SAMPLE_SUPABASE_PUBLISHABLE_KEY", "sample-publishable");
    vi.stubEnv("SAMPLE_SUPABASE_SERVICE_ROLE_KEY", "sample-service");
    const fetchMock = vi.fn(async () => response({ accepted: true, send: true, invitationId: UUID, deliveryVersion: 1 }));
    vi.stubGlobal("fetch", fetchMock);

    for (const body of [
      { action: "create", email: "sample.member@example.com", fullName: "Sample Member", chapterId: "wor", initialRole: null, locale: "en" },
      { action: "resend", invitationId: UUID },
      { action: "revoke", invitationId: UUID },
    ]) {
      const out = await run(sampleRequest(body));
      expect(out.status).toBe(404);
      expect(out.body).toEqual({ error: "not-available" });
    }
    // Not a single RPC or Resend call happened on the SAMPLE surface.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([["administrator", undefined], ["roster", "roster"]])("passes the shared test locale through a %s invitation", async (_name, source) => {
    languageFixture.extra = "xx";
    const fetchMock = vi.fn().mockResolvedValue(response({ accepted: true, send: false }));
    vi.stubGlobal("fetch", fetchMock);
    const body = { action: "create", email: "person@example.invalid", fullName: "Fictional Person", chapterId: "campaign", source, locale: "xx" };
    expect((await run(request(body))).status).toBe(202);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).p_locale).toBe("xx");
  });

  // REQ-UNIONGROUND-INVITATION-SUGGESTIONS-AND-ACCESS-REQUESTS-20261030: an
  // approved member suggestion names its request; one RPC approves it and
  // creates the invitation, and the email goes out as for any invitation.
  it("approves a member suggestion and creates its invitation in one call, then delivers", async () => {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
      if (String(url).includes("approve_member_request_invitation")) {
        return response({ accepted: true, send: true, invitationId: UUID, deliveryVersion: 1, expiresAt: "2026-10-31T19:15:00Z" });
      }
      if (String(url) === "https://api.resend.com/emails") return response({ id: "mail-1" });
      if (String(url).includes("record_member_invitation_delivery")) return response({ recorded: true });
      throw new Error(`unexpected ${url}`);
    }));
    const out = await run(request({
      action: "create", requestId: "20000000-0000-4000-8000-0000000000AB", email: "Yuqing@Example.com", fullName: "Yuqing Li",
      chapterId: "wor", initialRole: null, locale: "en",
    }));
    expect(out.status).toBe(202);
    expect(calls.map((call) => call.url)).toEqual([
      `${SUPABASE}/rest/v1/rpc/approve_member_request_invitation`,
      "https://api.resend.com/emails",
      `${SUPABASE}/rest/v1/rpc/record_member_invitation_delivery`,
    ]);
    expect(calls[0].body).toMatchObject({ p_request_id: "20000000-0000-4000-8000-0000000000ab", p_email: "yuqing@example.com", p_locale: "en" });
    expect(calls[0].body.p_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(calls[1].body.to).toEqual(["yuqing@example.com"]);
  });

const MEMBER = "30000000-0000-4000-8000-000000000003";
function memberFetch(calls, { user = { id: MEMBER }, userStatus = 200, session = MEMBER, sessionStatus = 200, create = null } = {}) {
    return vi.fn(async (url, init) => {
      const target = String(url);
      calls.push({ url: target, headers: init?.headers ?? {}, body: init?.body ? JSON.parse(init.body) : null });
      if (target === `${SUPABASE}/auth/v1/user`) return response(user, userStatus);
      if (target.endsWith("/rpc/member_sent_invitation_session")) return response(sessionStatus === 200 ? session : { code: "42501", message: "mfa required" }, sessionStatus);
      if (target.endsWith("/rpc/create_member_sent_invitation")) {
        return create ?? response({ accepted: true, send: true, invitationId: UUID, deliveryVersion: 1, expiresAt: "2026-11-11T19:15:00Z" });
      }
      if (target === "https://api.resend.com/emails") return response({ id: "mail-1" });
      if (target.endsWith("/rpc/record_member_sent_invitation_delivery")) return response({ recorded: true });
      throw new Error(`unexpected ${target}`);
    });
  }
  it("passes the shared test locale through a member invitation and renders English fallback copy", async () => {
    languageFixture.extra = "xx";
    const calls = [];
    vi.stubGlobal("fetch", memberFetch(calls));
    expect((await run(request({ action: "member-send", email: "person@example.invalid", fullName: "Fictional Person", locale: "xx" }))).status).toBe(202);
    await settleAfterAnswer();
    expect(calls[2].body.p_locale).toBe("xx");
    expect(calls[3].body.html).toContain('<html lang="en">');
  });

  it("verifies the member, then creates, mails and records their invitation under the service role with its own secret", async () => {
    vi.mocked(deskInvitationNames).mockResolvedValue({ organization: "Example Workers", inviter: "Sam Okafor", source: "administrator" });
    const calls = [];
    vi.stubGlobal("fetch", memberFetch(calls));
    // A chapter, a role or a token in the body is ignored: the server picks the chapter, grants none and makes the secret.
    const out = await run(request({ action: "member-send", email: "Dana@Example.com", fullName: "Dana Wu", locale: "es", chapterId: "other", initialRole: "admin", tokenHash: "f".repeat(64) }));
    expect(out).toEqual({ status: 202, headers: expect.any(Object), body: { accepted: true } });
    await settleAfterAnswer();
    expect(calls.map((call) => call.url)).toEqual([
      `${SUPABASE}/auth/v1/user`,
      `${SUPABASE}/rest/v1/rpc/member_sent_invitation_session`,
      `${SUPABASE}/rest/v1/rpc/create_member_sent_invitation`,
      "https://api.resend.com/emails",
      `${SUPABASE}/rest/v1/rpc/record_member_sent_invitation_delivery`,
    ]);
    // The member's own bearer only reaches the gateway and the session check.
    expect(calls[1].headers.Authorization).toBe("Bearer member-token");
    for (const call of [calls[2], calls[4]]) {
      expect(call.headers.apikey).toBe("server-secret-key");
      expect(call.headers.Authorization).not.toBe("Bearer member-token");
    }
    expect(Object.keys(calls[2].body).sort()).toEqual(["p_actor", "p_email", "p_full_name", "p_locale", "p_token_hash"]);
    expect(calls[2].body).toMatchObject({ p_actor: MEMBER, p_email: "dana@example.com", p_full_name: "Dana Wu", p_locale: "es" });
    expect(calls[2].body.p_token_hash).not.toBe("f".repeat(64));
    // The emailed link carries the secret whose digest the server stored.
    const secret = /#invite=([A-Za-z0-9_-]+)/u.exec(calls[3].body.text)[1];
    const { createHash } = await import("node:crypto");
    expect(createHash("sha256").update(secret).digest("hex")).toBe(calls[2].body.p_token_hash);
    expect(calls[4].body).toEqual({ p_actor: MEMBER, p_invitation_id: UUID, p_delivery_version: 1, p_outcome: "sent" });
    // #9046: the platform is the sender; the member is named in the body only.
    expect(calls[3].body.text).toContain("Union Ground envió esta invitación en nombre de Sam Okafor, una persona de Example Workers.");
    expect(calls[3].body.from).toBe("Union Ground <alerts@app.unionground.test>");
    expect(calls[3].body.subject).not.toContain("Sam Okafor");
  });

  // An earlier access fix.
  it("answers a member the same, before any email, whether or not the address has an account or the send fails", async () => {
    const send = () => run(request({ action: "member-send", email: "dana@example.com", fullName: "Dana Wu", locale: "en" }));
    const answers = [];
    const recorded = [];
    const reported = [];
    for (const scenario of ["has-account", "new-sent", "new-provider-down", "new-record-fails"]) {
      vi.mocked(captureServerFailure).mockClear();
      const calls = [];
      let releaseEmail;
      const email = new Promise((resolve) => { releaseEmail = resolve; });
      const base = memberFetch(calls, scenario === "has-account" ? { create: response({ accepted: true, send: false }) } : {});
      vi.stubGlobal("fetch", vi.fn(async (url, init) => {
        const target = String(url);
        if (target === "https://api.resend.com/emails") {
          calls.push({ url: target, body: JSON.parse(init.body) });
          // The provider has not answered yet when the member gets the answer.
          await email;
          return scenario === "new-provider-down" ? response({ message: "unavailable" }, 503) : response({ id: "mail-1" });
        }
        if (target.endsWith("/rpc/record_member_sent_invitation_delivery") && scenario === "new-record-fails") {
          calls.push({ url: target, body: JSON.parse(init.body) });
          return response({ message: "down" }, 503);
        }
        return base(url, init);
      }));
      answers.push(await send());
      releaseEmail();
      await settleAfterAnswer();
      recorded.push(calls.filter((call) => call.url.endsWith("/rpc/record_member_sent_invitation_delivery")).map((call) => call.body.p_outcome));
      // Every report carries the status alone: no address, member or other value.
      for (const args of vi.mocked(captureServerFailure).mock.calls) expect(args).toEqual([expect.any(Number)]);
      reported.push(vi.mocked(captureServerFailure).mock.calls.map(([status]) => status).filter((status) => status >= 500));
    }
    for (const answer of answers) expect(answer).toEqual({ status: 202, headers: expect.any(Object), body: { accepted: true } });
    // The outcome still lands on the invitation, where its administrators read it.
    expect(recorded).toEqual([[], ["sent"], ["failed"], ["sent"]]);
    // The member never sees a failure after the answer, but monitoring does,
    // as on Main: a failed send (502) and a failed save of its outcome (503).
    expect(reported).toEqual([[], [], [502], [503]]);
  });

  // Tooling ledger item 244 (a): something that throws after the member's
  // answer, outside deliver's own guards, is reported as 500 through
  // withReportedFallback, with the status alone, and the answer is unchanged.
  it("reports a failure thrown after a member's answer as 500, with the status alone", async () => {
    vi.mocked(captureServerFailure).mockClear();
    vi.mocked(invitationUrl).mockImplementationOnce(() => { throw new Error("dana@example.com"); });
    const calls = [];
    vi.stubGlobal("fetch", memberFetch(calls));
    const out = await run(request({ action: "member-send", email: "dana@example.com", fullName: "Dana Wu", locale: "en" }));
    expect(out).toEqual({ status: 202, headers: expect.any(Object), body: { accepted: true } });
    await settleAfterAnswer();
    // Nothing was sent or recorded, and the report carries only its status.
    expect(calls.some((call) => call.url === "https://api.resend.com/emails")).toBe(false);
    expect(calls.some((call) => call.url.endsWith("/rpc/record_member_sent_invitation_delivery"))).toBe(false);
    for (const args of vi.mocked(captureServerFailure).mock.calls) expect(args).toEqual([expect.any(Number)]);
    expect(vi.mocked(captureServerFailure).mock.calls.map(([status]) => status).filter((status) => status >= 500)).toEqual([500]);
  });

  it("refuses a member it cannot verify before creating anything", async () => {
    const send = (body = {}) => run(request({ action: "member-send", email: "dana@example.com", fullName: "Dana Wu", locale: "en", ...body }));
    for (const [options, expected] of [
      [{ userStatus: 401, user: { msg: "invalid" } }, { status: 403, body: { error: "not-permitted" } }],
      [{ userStatus: 503, user: {} }, { status: 503, body: { error: "service-unavailable" } }],
      [{ sessionStatus: 403 }, { status: 403, body: { error: "not-permitted" } }],
      [{ session: "40000000-0000-4000-8000-000000000004" }, { status: 403, body: { error: "not-permitted" } }],
      [{ user: { id: "not-a-uuid" } }, { status: 403, body: { error: "not-permitted" } }],
      [{ sessionStatus: 500 }, { status: 503, body: { error: "service-unavailable" } }],
    ]) {
      const calls = [];
      vi.stubGlobal("fetch", memberFetch(calls, options));
      expect(await send()).toMatchObject(expected);
      expect(calls.some((call) => call.url.includes("create_member_sent_invitation"))).toBe(false);
    }
    // Without the server key nothing about the member is even checked.
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const calls = [];
    vi.stubGlobal("fetch", memberFetch(calls));
    expect(await send()).toMatchObject({ status: 503, body: { error: "not-configured" } });
    expect(calls).toEqual([]);
  });

  it("answers a member's refusals without sending: switch off, malformed, blocked domain, duplicate and limit", async () => {
    const send = (body) => run(request({ action: "member-send", email: "dana@example.com", fullName: "Dana Wu", locale: "en", ...body }));
    let calls = [];
    vi.stubGlobal("fetch", memberFetch(calls, { create: response({ code: "42501", message: "worker invitations not permitted" }, 403) }));
    expect(await send({})).toMatchObject({ status: 403, body: { error: "not-permitted" } });
    calls = [];
    const fetchMock = memberFetch(calls);
    vi.stubGlobal("fetch", fetchMock);
    expect(await send({ fullName: "D" })).toMatchObject({ status: 400, body: { error: "invalid-request" } });
    expect(await send({ locale: "fr" })).toMatchObject({ status: 400, body: { error: "invalid-request" } });
    expect(await send({ email: "dana@agency.gov" })).toMatchObject({ status: 400, body: { error: "email-domain-blocked" } });
    // A first word longer than the stored first name allows is
    // refused before any address is looked at, so every address gets the same answer.
    for (const email of ["unused@example.com", "member@example.com", "invited@example.com"]) {
      expect(await send({ email, fullName: `${"A".repeat(81)} Wu` })).toEqual({ status: 400, headers: expect.any(Object), body: { error: "invalid-request" } });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    // An address with an account or a live invitation answers exactly like a sent one.
    vi.stubGlobal("fetch", memberFetch([], { create: response({ accepted: true, send: false }) }));
    expect(await send({})).toEqual({ status: 202, headers: expect.any(Object), body: { accepted: true } });
    const details = JSON.stringify({ limit: "limits.security.invitation_member_daily", retryAt: "2026-11-12T15:00:00Z" });
    vi.stubGlobal("fetch", memberFetch([], { create: response({ code: "P0001", message: "invitation rate limited", details }, 400) }));
    expect(await send({})).toMatchObject({ status: 429, body: { error: "rate-limited", limit: "limits.security.invitation_member_daily", retryAt: "2026-11-12T15:00:00.000Z" } });
  });

  it("refuses a malformed suggestion approval, and sends nothing when the request was already decided", async () => {
    const fetchMock = vi.fn(async () => response({ code: "22023", message: "request not found" }, 400));
    vi.stubGlobal("fetch", fetchMock);
    const base = { action: "create", email: "yuqing@example.com", fullName: "Yuqing Li", chapterId: "wor", locale: "en" };
    expect((await run(request({ ...base, requestId: "not-a-uuid" }))).status).toBe(400);
    expect((await run(request({ ...base, requestId: UUID, initialRole: "steward" }))).status).toBe(400);
    expect((await run(request({ ...base, requestId: UUID, source: "roster" }))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    const out = await run(request({ ...base, requestId: UUID }));
    expect(out).toMatchObject({ status: 400, body: { error: "request-unavailable" } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("approve_member_request_invitation");
  });

  // REQ-UNIONGROUND-CHAPTER-UNITS-WORKSITES-AND-LOCAL-PROFILE-20261030: the
  // #7663: the chosen unit is reserved atomically with the invitation.
  it("reserves the chosen unit atomically and sends nothing when reservation is refused", async () => {
    const UNIT = "6a1f2c43-1d2e-4c5b-9a8f-0b1c2d3e4f50";
    for (const refused of [false, true]) {
      const calls = [];
      vi.stubGlobal("fetch", vi.fn(async (url, init) => {
        calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
        if (String(url).includes("create_member_invitation")) return refused ? response({ code: "42501", message: "refused" }, 403) : response({ accepted: true, send: true, invitationId: UUID, deliveryVersion: 1, expiresAt: "2026-10-30T19:15:00Z" });
        if (String(url) === "https://api.resend.com/emails") return response({ id: "mail-1" });
        if (String(url).includes("record_member_invitation_delivery")) return response({ recorded: true });
        throw new Error(`unexpected ${url}`);
      }));
      const result = await run(request({ action: "create", email: "pete@example.org", fullName: "Pete Halvorsen", chapterId: "fleet", locale: "en", unitId: UNIT.toUpperCase() }));
      expect(result.status).toBe(refused ? 403 : 202);
      const order = calls.map((call) => call.url.split("/").pop());
      expect(order).not.toContain("set_member_invitation_unit");
      expect(calls[0].body.p_unit_id).toBe(UNIT);
      expect(order.includes("emails")).toBe(!refused);
    }
  });

  it("requires a steward unit and refuses carry-over fields before any provider request", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    const body = { action: "create", email: "fictional@example.invalid", fullName: "Fictional Person", chapterId: "campaign", initialRole: "steward", locale: "en" };
    for (const extra of [{}, { unitId: "not-a-unit" }, { unitId: UUID, legacyChapterCoverage: true }, { unitId: UUID, legacy_chapter_coverage: true }]) expect((await run(request({ ...body, ...extra }))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(response({ accepted: true, send: false }));
    expect((await run(request({ ...body, unitId: UUID }))).status).toBe(202);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ p_initial_role: "steward", p_unit_id: UUID });
  });

  it("refuses a malformed unit and never names a unit on a duplicate or roster row", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const bad = await run(request({ action: "create", email: "pete@example.org", fullName: "Pete Halvorsen", chapterId: "fleet", locale: "en", unitId: "garage-4" }));
    expect(bad.status).toBe(400);
    const roster = await run(request({ action: "create", email: "pete@example.org", fullName: "Pete Halvorsen", chapterId: "fleet", locale: "en", source: "roster", unitId: UUID }));
    expect(roster.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      calls.push(String(url));
      return response({ accepted: true, send: false });
    }));
    expect((await run(request({ action: "create", email: "pete@example.org", fullName: "Pete Halvorsen", chapterId: "fleet", locale: "en", unitId: UUID }))).status).toBe(202);
    expect(calls.some((url) => url.includes("set_member_invitation_unit"))).toBe(false);
  });
});

describe("organization admin re-invitation of a former member", () => {
  it("routes a former-member invitation to the organization-admin RPC with no name and no starting access", async () => {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      calls.push({ url: String(url), init, body: init?.body ? JSON.parse(init.body) : null });
      if (String(url).includes("create_former_member_invitation")) {
        return response({ accepted: true, send: true, invitationId: UUID, deliveryVersion: 1, expiresAt: "2026-09-27T15:15:00Z" });
      }
      if (String(url) === "https://api.resend.com/emails") return response({ id: "mail-9" });
      if (String(url).includes("record_member_invitation_delivery")) return response({ recorded: true });
      throw new Error(`unexpected ${url}`);
    }));

    const out = await run(request({
      action: "create", email: " Former.Member@Example.com ", chapterId: "wor", locale: "en", formerMember: true,
    }));

    expect(out.status).toBe(202);
    expect(out.body).toEqual({ accepted: true });
    expect(calls.map((call) => call.url)).toEqual([
      `${SUPABASE}/rest/v1/rpc/create_former_member_invitation`,
      "https://api.resend.com/emails",
      `${SUPABASE}/rest/v1/rpc/record_member_invitation_delivery`,
    ]);
    expect(calls[0].init.headers).toMatchObject({ apikey: "publishable-key", Authorization: "Bearer member-token" });
    expect(calls[0].body).toEqual({
      p_email: "former.member@example.com", p_chapter_id: "wor", p_locale: "en",
      p_token_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(JSON.stringify(calls[0].body)).not.toContain("p_full_name");
    expect(JSON.stringify(calls[0].body)).not.toContain("p_initial_role");
  });

  it("refuses a former-member invitation that asks for starting access before any provider call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const out = await run(request({
      action: "create", email: "former.member@example.com", chapterId: "wor", locale: "en", formerMember: true, initialRole: "steward",
    }));
    expect(out).toMatchObject({ status: 400, body: { error: "invalid-request" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps the organization-admin refusal of a former-member invitation to not-permitted", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      if (String(url).includes("create_former_member_invitation")) return response({ message: "organization admin role required" }, 403);
      throw new Error(`unexpected ${url}`);
    }));
    const out = await run(request({ action: "create", email: "former.member@example.com", chapterId: "wor", locale: "es", formerMember: true }));
    expect(out).toMatchObject({ status: 403, body: { error: "not-permitted" } });
  });

  // REQ-UNIONGROUND-BLOCK-GOVERNMENT-AND-EMPLOYER-EMAIL-DOMAINS-20261102.
  it.each([
    ["an ordinary", { fullName: "New Worker", initialRole: "steward", unitId: "11111111-2222-4333-8444-555555555555" }],
    ["a roster", { fullName: "New Worker", source: "roster" }],
  ])("refuses %s invitation to a government address before any provider call", async (_label, fields) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const out = await run(request({ action: "create", email: "member@agency.gov", chapterId: "wor", locale: "en", ...fields }));
    expect(out).toMatchObject({ status: 400, body: { error: "email-domain-blocked" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lets a former member on a government address be re-invited to the account they already have", async () => {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      calls.push(String(url));
      if (String(url).includes("create_former_member_invitation")) return response({ accepted: true, send: false });
      throw new Error(`unexpected ${url}`);
    }));
    const out = await run(request({ action: "create", email: "former.member@agency.gov", chapterId: "wor", locale: "en", formerMember: true }));
    expect(out.body?.error).not.toBe("email-domain-blocked");
    expect(calls).toContain(`${SUPABASE}/rest/v1/rpc/create_former_member_invitation`);
  });
});

describe("bounded SAMPLE invitation proof mail", () => {
const fields = { action: "create", email: "proof.member@example.com", fullName: "Proof Worker", chapterId: "wor", initialRole: null, locale: "en" };
const proofRequest = (body = fields, origin = "https://demo.example.com") => ({
    method: "POST", headers: { host: "demo.example.com", origin, authorization: "Bearer sample-admin" }, body,
  });
  it("refuses an unlisted create recipient before reserving or mailing", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    expect((await run(proofRequest({ ...fields, email: "other@example.com" }))).status).toBe(403);
    // #8171: a member's own invitation keeps the same SAMPLE recipient allowlist.
    expect((await run(proofRequest({ action: "member-send", email: "other@example.com", fullName: "Proof Worker", locale: "en" }))).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a mismatched request origin", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    expect((await run(proofRequest(fields, "https://unionground.org"))).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses an unlisted create recipient before reserving or mailing", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    expect((await run(proofRequest({ ...fields, email: "other@example.com" }))).status).toBe(403);
    // #8171: a member's own invitation keeps the same SAMPLE recipient allowlist.
    expect((await run(proofRequest({ action: "member-send", email: "other@example.com", fullName: "Proof Worker", locale: "en" }))).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a mismatched request origin", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    expect((await run(proofRequest(fields, "https://app.unionground.test"))).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("roster import invitations", () => {
function roster(extra = {}) {
    return request({ action: "create", email: "roster.member@example.com", fullName: "Roster Worker",
      chapterId: "wor", initialRole: "", locale: "en", source: "roster", ...extra });
  }
  it("creates through the roster RPC without a starting access and says the link lasts 7 days", async () => {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
      if (String(url).includes("create_roster_member_invitation")) {
        return response({ accepted: true, send: true, invitationId: UUID, deliveryVersion: 1, expiresAt: "2026-10-29T03:00:00Z", source: "roster" });
      }
      if (String(url) === "https://api.resend.com/emails") return response({ id: "mail-1" });
      if (String(url).includes("record_member_invitation_delivery")) return response({ recorded: true });
      throw new Error(`unexpected ${url}`);
    }));

    const out = await run(roster());

    expect(out).toMatchObject({ status: 202, body: { accepted: true } });
    expect(calls[0].url).toBe(`${SUPABASE}/rest/v1/rpc/create_roster_member_invitation`);
    expect(calls[0].body).toEqual({ p_email: "roster.member@example.com", p_full_name: "Roster Worker",
      p_chapter_id: "wor", p_locale: "en", p_token_hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    for (const body of [calls[1].body.text, calls[1].body.html]) {
      expect(body).toContain("This private link expires in 7 days and works once.");
      expect(body).not.toContain("15 minutes");
    }
  });

const OFFICER = "20000000-0000-4000-8000-000000000002";
function officerFetch(calls, scenario, email = Promise.resolve(), session = { userId: OFFICER, chapterId: "wor" }) {
    return vi.fn(async (url, init) => {
      const target = String(url);
      calls.push({ url: target, headers: init?.headers ?? {}, body: init?.body ? JSON.parse(init.body) : null });
      if (target === `${SUPABASE}/auth/v1/user`) return response({ id: OFFICER });
      if (target.endsWith("/rpc/roster_officer_invitation_session")) {
        return session ? response(session) : response({ code: "42501", message: "roster officer required" }, 403);
      }
      if (target.endsWith("/rpc/create_roster_officer_invitation")) {
        return response(scenario === "has-account" ? { accepted: true, send: false }
          : { accepted: true, send: true, invitationId: UUID, deliveryVersion: 1, source: "roster" });
      }
      if (target === "https://api.resend.com/emails") {
        await email;
        return scenario === "new-provider-down" ? response({ message: "unavailable" }, 503) : response({ id: "mail-1" });
      }
      if (target.endsWith("/rpc/record_roster_officer_invitation_delivery")) return response({ recorded: true });
      throw new Error(`unexpected ${target}`);
    });
  }
  it("sends a roster officer's row through the server, answering the same before any email", async () => {
    const answers = [];
    const recorded = [];
    for (const scenario of ["has-account", "new-sent", "new-provider-down"]) {
      const calls = [];
      let releaseEmail;
      const email = new Promise((resolve) => { releaseEmail = resolve; });
      vi.stubGlobal("fetch", officerFetch(calls, scenario, email));
      // The provider has not answered when the officer gets the answer.
      answers.push(await run(roster({ office: true })));
      releaseEmail();
      await settleAfterAnswer();
      const create = calls.find((call) => call.url.endsWith("/rpc/create_roster_officer_invitation"));
      expect(create.headers.Authorization ?? create.headers.authorization).toBe("Bearer server-secret-key");
      expect(create.body).toEqual({ p_actor: OFFICER, p_chapter_id: "wor", p_email: "roster.member@example.com",
        p_full_name: "Roster Worker", p_locale: "en", p_token_hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
      // The officer's own token never calls the roster create.
      expect(calls.some((call) => call.url.endsWith("/rpc/create_roster_member_invitation"))).toBe(false);
      expect(calls.filter((call) => call.url === "https://api.resend.com/emails")).toHaveLength(scenario === "has-account" ? 0 : 1);
      recorded.push(...calls.filter((call) => call.url.endsWith("/rpc/record_roster_officer_invitation_delivery")).map((call) => call.body));
    }
    for (const answer of answers) expect(answer).toEqual({ status: 202, headers: expect.any(Object), body: { accepted: true } });
    expect(recorded.map((body) => [body.p_actor, body.p_outcome])).toEqual([[OFFICER, "sent"], [OFFICER, "failed"]]);
  });

  it("answers a roster officer stopped at an unverified organization's founding cap with 429", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      const target = String(url);
      if (target === `${SUPABASE}/auth/v1/user`) return response({ id: OFFICER });
      if (target.endsWith("/rpc/roster_officer_invitation_session")) return response({ userId: OFFICER, chapterId: "wor" });
      if (target.endsWith("/rpc/create_roster_officer_invitation")) return response({ code: "P0001", message: "invitation rate limited" }, 400);
      throw new Error(`unexpected ${target}`);
    }));
    expect(await run(roster({ office: true }))).toMatchObject({ status: 429, body: { error: "rate-limited" } });
  });

  it("refuses a roster officer row when the officer's own session or chapter does not check out", async () => {
    for (const session of [null, { userId: UUID, chapterId: "wor" }, { userId: OFFICER, chapterId: "other" }]) {
      const calls = [];
      vi.stubGlobal("fetch", officerFetch(calls, "new-sent", Promise.resolve(), session));
      expect(await run(roster({ office: true }))).toMatchObject({ status: 403, body: { error: "not-permitted" } });
      expect(calls.some((call) => call.url.endsWith("/rpc/create_roster_officer_invitation"))).toBe(false);
    }
    // An office flag on anything but a roster row is refused before any call.
    const calls = [];
    vi.stubGlobal("fetch", officerFetch(calls, "new-sent"));
    expect((await run(request({ action: "create", email: "a@example.com", fullName: "Ana Prueba", chapterId: "wor", initialRole: "", locale: "en", office: true }))).status).toBe(400);
    expect((await run(roster({ office: "yes" }))).status).toBe(400);
    expect(calls).toEqual([]);
  });

  // Two empty names are alike too: nobody may not count as the same person.
  it("takes no unnamed caller for the person of an empty session", async () => {
    const asks = { member: () => run(request({ action: "member-send", email: "dana@example.com", fullName: "Dana Wu", locale: "en" })), officer: () => run(roster({ office: true })) };
    for (const user of [response({ msg: "invalid" }, 401), response({}), response({ id: "" }), response({ id: "not-a-uuid" })]) {
      for (const [name, ask] of Object.entries(asks)) {
        const calls = [];
        vi.stubGlobal("fetch", vi.fn(async (url) => {
          calls.push(String(url).split("/").at(-1));
          if (calls.at(-1) === "user") return user;
          if (calls.at(-1) === "member_sent_invitation_session") return response(null);
          if (calls.at(-1) === "roster_officer_invitation_session") return response({ userId: null, chapterId: "wor" });
          return response({ accepted: true, send: false });
        }));
        expect(await ask(), name).toMatchObject({ status: 403, body: { error: "not-permitted" } });
        expect(calls.filter((call) => call.startsWith("create_"))).toEqual([]);
      }
    }
  });

  it("keeps the 15-minute wording for an ad-hoc invitation and the Spanish 7-day wording for a roster one", async () => {
    const sent = [];
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      if (String(url).includes("create_roster_member_invitation")) return response({ accepted: true, send: true, invitationId: UUID, deliveryVersion: 1, source: "roster" });
      if (String(url).includes("create_member_invitation")) return response({ accepted: true, send: true, invitationId: UUID, deliveryVersion: 1 });
      if (String(url) === "https://api.resend.com/emails") { sent.push(JSON.parse(init.body).text); return response({ id: "mail" }); }
      return response({ recorded: true });
    }));
    await run(request({ action: "create", email: "adhoc@example.com", fullName: "Ad Hoc", chapterId: "wor", initialRole: "", locale: "en" }));
    await run(roster({ locale: "es" }));
    expect(sent[0]).toContain("This private link expires in 15 minutes and works once.");
    expect(sent[1]).toContain("Este enlace privado vence en 7 días y funciona una sola vez.");
  });

  it("answers a roster lookup-throttle refusal with the limit and its retry time, and sends nothing", async () => {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      calls.push(String(url));
      return response({ code: "P0001", message: "invitation rate limited",
        details: JSON.stringify({ limit: "limits.security.invitation_roster_lookup_hourly", retryAt: "2026-10-22T14:05:00.123+00:00" }) }, 400);
    }));
    const out = await run(roster());
    expect(out).toMatchObject({ status: 429, body: { error: "rate-limited", limit: "limits.security.invitation_roster_lookup_hourly", retryAt: "2026-10-22T14:05:00.123Z" } });
    expect(calls).toEqual([`${SUPABASE}/rest/v1/rpc/create_roster_member_invitation`]);
  });

  it("answers a sending-limit refusal returned as a result with 429, and a malformed one with 503, sending nothing", async () => {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      calls.push(String(url));
      return response({ accepted: false, send: false, rateLimited: true,
        limit: "limits.security.invitation_roster_chapter_daily", retryAt: "2026-10-22T14:05:00.123+00:00" });
    }));
    const out = await run(roster());
    expect(out).toMatchObject({ status: 429, body: { error: "rate-limited", limit: "limits.security.invitation_roster_chapter_daily", retryAt: "2026-10-22T14:05:00.123Z" } });
    expect(calls).toEqual([`${SUPABASE}/rest/v1/rpc/create_roster_member_invitation`]);
    vi.stubGlobal("fetch", vi.fn(async () => response({ accepted: false, send: false, rateLimited: true, limit: "limits.security.invitation_admin_hourly", retryAt: "soon" })));
    expect(await run(roster())).toMatchObject({ status: 503, body: { error: "service-unavailable" } });
  });

  it("answers a roster failure after the lookup charge with 503 and sends nothing", async () => {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url) => { calls.push(String(url)); return response({ accepted: false, send: false, unavailable: true }); }));
    expect(await run(roster())).toMatchObject({ status: 503, body: { error: "service-unavailable" } });
    expect(calls).toEqual([`${SUPABASE}/rest/v1/rpc/create_roster_member_invitation`]);
  });

  it("does not turn an unknown or malformed limit detail into a retry time", async () => {
    for (const details of ['{"limit":"limits.security.invitation_admin_hourly","retryAt":"2026-10-22T14:05:00Z"}', '{"limit":"limits.security.invitation_roster_admin_hourly","retryAt":"soon"}', "not json", undefined]) {
      vi.stubGlobal("fetch", vi.fn(async () => response({ code: "P0001", message: "invitation rate limited", details }, 400)));
      expect(await run(roster())).toMatchObject({ status: 400, body: { error: "request-unavailable" } });
    }
  });

  it("refuses a roster row that asks for a starting access or a former member", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no provider call expected"); }));
    expect(await run(roster({ initialRole: "steward" }))).toMatchObject({ status: 400, body: { error: "invalid-request" } });
    expect(await run(roster({ formerMember: true, fullName: "" }))).toMatchObject({ status: 400, body: { error: "invalid-request" } });
  });
});

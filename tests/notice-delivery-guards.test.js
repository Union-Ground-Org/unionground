// @vitest-environment node
//
// A notice may only reach the phone and the sign-in it was meant for. These
// cases follow one push from the queue to the phone: a claim without a proper
// lease sends nothing, a phone that is not exactly the one named gets nothing,
// and the last question before sending needs a clear yes.
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import webpush from "web-push";
import dispatch, { assertLeases, createApnsHeaders, idempotencyKey, nativeInstallationAllowed, pushEndpointAllowed, pushTemplateFor, templateFor } from "../api/notifications-dispatch.js";
// This edition trusts no portal and pins no SAMPLE project, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));
vi.mock("../src/lib/sampleBackend.js", async (importOriginal) =>
  (await import("./helpers/b00-pinned-sample-backend.js")).pinnedSampleBackendModule(await importOriginal()));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project"));

vi.mock("web-push", () => ({ default: { sendNotification: vi.fn(), setVapidDetails: vi.fn() } }));

const DB = "https://project.supabase.co";
const PHONE = randomUUID();
const OTHER_PHONE = randomUUID();
const DELIVERY = randomUUID();
const TOKEN = randomBytes(80).toString("hex");
const HASH = createHash("sha256").update(TOKEN).digest("hex");
const HANDLE = randomBytes(32).toString("hex");
const phone = (more = {}) => ({ installationId: PHONE, tokenHash: HASH, targetKey: `native:${PHONE}`, provider: "fcm", environment: "production", token: TOKEN, sessionHandle: HANDLE, ...more });
const row = (more = {}) => ({ deliveryId: DELIVERY, attempt: 1, leaseEpoch: 1, kind: "messages", lang: "en", subscriptions: [], nativeInstallations: [phone()], ...more });
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

describe("the phone a notice goes to", () => {
  const apple = (more = {}) => phone({ provider: "apns", environment: "sandbox", token: "ab".repeat(32), ...more });

  it("is one whose number, token, provider and sign-in all fit", () => {
    for (const good of [phone(), apple(), apple({ environment: "production" }), phone({ installationId: PHONE.toUpperCase() })]) expect(nativeInstallationAllowed(good)).toBe(true);
  });

  it.each([
    ["nothing", null], ["text", "phone"], ["no number", phone({ installationId: undefined })], ["a longer number", phone({ installationId: `${PHONE}x`, targetKey: `native:${PHONE}x` })], ["text before the number", phone({ installationId: `x${PHONE}`, targetKey: `native:x${PHONE}` })],
    ["another phone's target", phone({ targetKey: `native:${OTHER_PHONE}` })], ["no target", phone({ targetKey: undefined })], ["a longer hash", phone({ tokenHash: `${HASH}0` })], ["a hash with text before it", phone({ tokenHash: `x${HASH}` })], ["no hash", phone({ tokenHash: null })],
    ["no sign-in", phone({ sessionHandle: undefined })], ["a longer sign-in", phone({ sessionHandle: `${HANDLE}0` })], ["a sign-in with text before it", phone({ sessionHandle: `x${HANDLE}` })], ["an unknown provider", phone({ provider: "web" })],
    ["a test phone at Google", phone({ environment: "sandbox" })], ["a short token", phone({ token: "a".repeat(19) })], ["a long token", phone({ token: "a".repeat(4097) })], ["a token with a space", phone({ token: `${TOKEN} x` })], ["a token that is no text", phone({ token: Array(30).fill("a") })],
    ["an unknown place at Apple", apple({ environment: "beta" })], ["an Apple token of odd length", apple({ token: "a".repeat(65) })], ["a short Apple token", apple({ token: "ab".repeat(15) })], ["an Apple token with other letters", apple({ token: "xy".repeat(32) })], ["an Apple token and more", apple({ token: `${"ab".repeat(32)} ` })],
  ])("is not %s", (_, wrong) => expect(nativeInstallationAllowed(wrong)).toBe(false));

  it("is reached at a push service's own address only", () => {
    for (const good of ["https://fcm.googleapis.com/fcm/send/a", "https://updates.push.services.mozilla.com/x", "https://wns2-by3p.notify.windows.com/w", "https://web.push.apple.com/Q"]) expect(pushEndpointAllowed(good)).toBe(true);
    for (const bad of [undefined, null, "", 7, "text", "http://fcm.googleapis.com/a", "https://googleapis.com.attacker.example/a", "https://evilgoogleapis.com/a", "https://attacker.example/?googleapis.com", "https://localhost/a", "https://169.254.169.254/latest"]) expect(pushEndpointAllowed(bad)).toBe(false);
  });
});

describe("a claimed notice", () => {
  it("is sent only under a lease the result can be written to", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => assertLeases("push", [row(), row({ attempt: 2, leaseEpoch: 9 })])).not.toThrow();
    for (const wrong of [{ deliveryId: "" }, { deliveryId: 7 }, { deliveryId: undefined }, { attempt: 0 }, { attempt: 1.5 }, { attempt: "1" }, { attempt: undefined }, { leaseEpoch: 0 }, { leaseEpoch: null }, { leaseEpoch: 2 ** 60 }]) expect(() => assertLeases("push", [row(), row(wrong)]), JSON.stringify(wrong)).toThrow("without a usable lease");
    expect(() => assertLeases("push", [null])).toThrow("without a usable lease");
    vi.restoreAllMocks();
  });

  it("is one message however often it is tried", () => {
    expect(idempotencyKey(DELIVERY)).toBe(idempotencyKey(DELIVERY));
    expect(idempotencyKey(DELIVERY)).not.toBe(idempotencyKey(randomUUID()));
  });

  it("says nothing private on a locked screen", () => {
    const secret = { title: "Ana Fictional was suspended", body: "Meeting with Ben", reference: "G-12", copyKey: null };
    for (const kind of ["cases", "forms", "votes", "appointments", "workload", "messages", "events"]) for (const lang of ["en", "es", "xx", undefined]) expect(JSON.stringify(pushTemplateFor(kind, lang, secret)) ?? "").not.toMatch(/Ana|Ben|G-12|suspended/);
    expect(pushTemplateFor("unknown", "en", null)).toBeNull();
    // A letter may name its topic, a locked screen may not.
    for (const kind of ["cases", "forms", "votes", "appointments"]) expect(pushTemplateFor(kind, "en").subject).not.toBe(templateFor(kind, "en").subject);
    // A private message between two people is not told apart from any other notice, and no other sender is known.
    expect(pushTemplateFor("messages", "en", { source: "peer" })).toEqual(pushTemplateFor("cases", "en"));
    expect(templateFor("messages", "en", { source: "peer" })).toEqual(pushTemplateFor("cases", "en"));
    for (const source of ["other", "", 0]) expect([templateFor("messages", "en", { source }), pushTemplateFor("messages", "en", { source })]).toEqual([null, null]);
  });
});

describe("a general notice", () => {
  const FIXED = ["member_support.steward_changed", "member_qa.official_reply", "digital_action.published", "bid.results.posted", "bid.results.corrected"];
  it("leaves the building only with one of the fixed texts, and only when the queue wrote it", () => {
    for (const copyKey of FIXED) {
      expect(pushTemplateFor("general", "en", { copyKey }), copyKey).toEqual(pushTemplateFor("cases", "en"));
      expect(pushTemplateFor("general", "en", { copyKey, source: "peer" }), copyKey).toBeNull();
    }
    for (const metadata of [null, {}, { copyKey: "written.by.hand" }, { copyKey: "constructor" }]) expect([pushTemplateFor("general", "en", metadata), templateFor("general", "en", metadata)]).toEqual([null, null]);
  });

  it("a receipt carries its own eight signs and nothing else", () => {
    const receipt = (receiptCode) => templateFor("workload", "en", { event: "receipt", receiptCode });
    expect(JSON.stringify(receipt("0a1b2c3d"))).toContain("0a1b2c3d");
    for (const wrong of ["0a1b2c3d Ana", "Ana 0a1b2c3d", "0a1b2c3", "0A1B2C3D", null]) expect(receipt(wrong), wrong).toBeNull();
    expect(templateFor("workload", "en", { event: "reminder" })).not.toBeNull();
    expect(templateFor("workload", "en", { event: "reminder", receiptCode: "0a1b2c3d" })).toBeNull();
  });
});

describe("the last question before a phone gets a notice", () => {
  let claims;
  let allowed;
  let calls;
  beforeEach(() => {
    calls = [];
    claims = [row()];
    allowed = true;
    for (const [name, value] of Object.entries({
      CRON_SECRET: "cron-test-secret-xxxxxxxxxxxxxxxxxxxxxxxx", VITE_SUPABASE_URL: DB, SUPABASE_SERVICE_ROLE_KEY: "server", VITE_SUPABASE_PUBLISHABLE_KEY: "public",
      FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ project_id: "fictional-app", client_email: "push@fictional-app.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }),
    })) vi.stubEnv(name, value);
    for (const name of ["RESEND_API_KEY", "NOTIFY_FROM_ADDRESS", "NOTIFY_KILL_SWITCH", "VITE_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "APNS_TEAM_ID", "APNS_KEY_ID", "APNS_PRIVATE_KEY", "APNS_BUNDLE_ID"]) vi.stubEnv(name, "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (url, init = {}) => {
      const name = String(url).startsWith(DB) ? String(url).split("/").at(-1) : new URL(String(url)).hostname;
      const body = typeof init.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : null;
      calls.push({ name, body });
      if (name === "authorize_native_push_dispatch") { if (allowed instanceof Error) throw allowed; return allowed instanceof Response ? allowed : Response.json(allowed); }
      const answers = {
        claim_notification_deliveries: body?.p_channel === "push" ? claims.splice(0) : [], record_notification_delivery_results: { applied: body?.p_results?.length ?? 0, ignored: 0 },
        claim_account_notice_mail: [], get_notification_dispatch_health: { queue: { pending_email: 0, pending_push: 0 } }, expire_notification_deliveries: { expired: 0 }, "oauth2.googleapis.com": { access_token: "o".repeat(40) }, "fcm.googleapis.com": { name: "m" },
      };
      return Response.json(answers[name] ?? 0);
    }));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  async function run() {
    calls = [];
    const out = {};
    await dispatch({ method: "GET", headers: { host: "app.unionground.test", authorization: "Bearer cron-test-secret-xxxxxxxxxxxxxxxxxxxxxxxx" } }, { status(code) { out.code = code; return this; }, setHeader() {}, end(text) { out.body = JSON.parse(text); } });
    return { ...out, sent: calls.filter(({ name }) => name === "fcm.googleapis.com").map(({ body }) => body), asked: calls.filter(({ name }) => name === "authorize_native_push_dispatch").map(({ body }) => body), written: calls.filter(({ name }) => name === "record_notification_delivery_results").flatMap(({ body }) => body.p_results) };
  }

  it("names the delivery, the lease, the phone and the sign-in, and a yes sends one notice", async () => {
    const { sent, asked, written } = await run();
    expect(asked).toEqual([{ p_delivery_id: DELIVERY, p_attempt: 1, p_lease_epoch: 1, p_installation_id: PHONE, p_provider: "fcm", p_environment: "production", p_token_hash: HASH, p_session_handle: HANDLE }]);
    expect(sent).toHaveLength(1);
    expect(sent[0].message.token).toBe(TOKEN);
    expect(written).toEqual([expect.objectContaining({ deliveryId: DELIVERY, status: "sent" })]);
  });

  it("gives up only phones nobody has used for 60 days", async () => {
    await run();
    const cleanups = calls.filter(({ name }) => name === "prune_stale_native_push_installations");
    expect(cleanups).toHaveLength(1);
    expect((Date.now() - Date.parse(cleanups[0].body.p_before)) / 86_400_000).toBeCloseTo(60, 1);
  });

  it("is answered with a no: the phone gets nothing and the notice is not called sent", async () => {
    allowed = false;
    const { sent, written } = await run();
    expect(sent).toEqual([]);
    expect(written).toEqual([expect.objectContaining({ deliveryId: DELIVERY })]);
    expect(written[0].status).not.toBe("sent");
  });

  it("is answered with anything else: it waits, nothing is sent", async () => {
    for (const answer of ["true", 1, null, {}, new Response("{}", { status: 500 }), new Error("down")]) {
      claims = [row()];
      allowed = answer;
      const { sent, written } = await run();
      expect(sent, String(answer)).toEqual([]);
      expect(written, String(answer)).toEqual([expect.objectContaining({ status: "deferred" })]);
    }
  });

  it("waits with a paused topic instead of giving the phone up", async () => {
    allowed = false;
    for (const copyKey of ["member_qa.official_reply", "digital_action.published"]) {
      claims = [row({ kind: "general", copyKey })];
      const { sent, written } = await run();
      expect([sent, written.map(({ status }) => status)]).toEqual([[], ["deferred"]]);
    }
  });

  it("is not even asked for a phone that does not fit, and the other phone still gets its notice", async () => {
    claims = [row({ nativeInstallations: [phone({ targetKey: `native:${randomUUID()}` }), phone()] })];
    const { sent, asked } = await run();
    expect(asked).toHaveLength(1);
    expect(sent).toHaveLength(1);
    // An older claim that names no sign-in at all waits as a whole.
    const { sessionHandle: _gone, ...older } = phone();
    claims = [row({ nativeInstallations: [older, phone()] })];
    const waiting = await run();
    expect([waiting.sent, waiting.asked, waiting.written.map(({ status }) => status)]).toEqual([[], [], ["deferred"]]);
  });

  it("is not asked for a kind that never leaves the building", async () => {
    claims = [row({ kind: "unknown" })];
    const { sent, asked, written } = await run();
    expect([sent, asked, written.map(({ status }) => status)]).toEqual([[], [], ["skipped"]]);
  });

  it("is never reached through a claim without a lease", async () => {
    claims = [row({ leaseEpoch: null })];
    const { sent, asked, code } = await run();
    expect([sent, asked, code]).toEqual([[], [], 500]);
  });

  describe("for a browser", () => {
    const ENDPOINT = "https://fcm.googleapis.com/fcm/send/a";
    const browser = (more = {}) => ({ endpoint: ENDPOINT, targetKey: `web:${createHash("sha256").update(ENDPOINT).digest("hex")}`, p256dh: "p", auth: "a", ...more });
    const sent = () => vi.mocked(webpush.sendNotification).mock.calls.map(([target]) => target.endpoint);
    beforeEach(() => {
      vi.stubEnv("VITE_VAPID_PUBLIC_KEY", "public");
      vi.stubEnv("VAPID_PRIVATE_KEY", "private");
      vi.stubEnv("VAPID_CONTACT", "mailto:alerts@example.org");
      vi.mocked(webpush.sendNotification).mockReset().mockResolvedValue({});
      claims = [row({ nativeInstallations: [], subscriptions: [browser()] })];
    });

    it("the notice carries fixed words and a place in the app, nothing else", async () => {
      claims = [row({ kind: "cases", title: "Ana Fictional", body: "was suspended", nativeInstallations: [], subscriptions: [browser()] })];
      const { written } = await run();
      expect(sent()).toEqual([ENDPOINT]);
      const words = JSON.parse(vi.mocked(webpush.sendNotification).mock.calls[0][1]);
      expect(words).toEqual({ title: "Something needs your attention", body: "Open Union Ground to see what's new.", url: "/m?notifications=1" });
      expect(written).toEqual([expect.objectContaining({ status: "sent" })]);
    });

    it("it goes to an address only under the name it was claimed with", async () => {
      claims = [row({ nativeInstallations: [], subscriptions: [browser({ targetKey: "web:other" }), browser({ targetKey: undefined }), browser({ endpoint: "https://attacker.example/a" })] })];
      const { written } = await run();
      expect(sent()).toEqual([]);
      expect(written).toEqual([expect.objectContaining({ status: "failed" })]);
    });

    it("an address that is gone is taken off the list, one that only fails is not", async () => {
      const removed = () => calls.filter(({ name }) => name.startsWith("member_push_subscriptions")).length;
      for (const [statusCode, times] of [[404, 1], [410, 1], [500, 0], [403, 0]]) {
        vi.mocked(webpush.sendNotification).mockRejectedValue(Object.assign(new Error("push"), { statusCode }));
        claims = [row({ nativeInstallations: [], subscriptions: [browser()] })];
        await run();
        expect(removed(), String(statusCode)).toBe(times);
      }
    });
  });

  it("is skipped with every other step when the switch is off, and refused without the scheduler's secret", async () => {
    vi.stubEnv("NOTIFY_KILL_SWITCH", "1");
    const { body, sent, asked } = await run();
    expect([body.disabled, sent, asked, claims.length]).toEqual([true, [], [], 1]);
    vi.stubEnv("NOTIFY_KILL_SWITCH", "");
    vi.stubEnv("CRON_SECRET", "another-test-secret-xxxxxxxxxxxxxxxxxxxxx");
    expect((await run()).code).toBe(401);
    expect(calls).toEqual([]);
  });
});

it("Apple's headers name the app and nothing of the member", () => {
  const headers = createApnsHeaders({ authenticationToken: "jwt", authenticationTokenIssuedAt: Math.floor(Date.now() / 1000), bundleId: "net.example.app" }, phone({ provider: "apns", token: "ab".repeat(32) }));
  expect(headers["apns-topic"]).toBe("net.example.app");
  for (const own of [HANDLE, PHONE, HASH]) expect(JSON.stringify(headers)).not.toContain(own);
});

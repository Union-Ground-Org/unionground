// @vitest-environment node
import { createHash, generateKeyPairSync, verify as cryptoVerify } from "node:crypto";
import { EventEmitter } from "node:events";
import { constants as http2Constants } from "node:http2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pushMock = vi.hoisted(() => ({
  sendNotification: vi.fn(),
  setVapidDetails: vi.fn(),
}));
vi.mock("web-push", () => ({ default: pushMock }));

import handler, { DISPATCH_BUDGETS, TEMPLATES, PUSH_SENSITIVE_KINDS, assertLeases, createApnsHeaders, createApnsJwt, createFcmAssertion, idempotencyKey, nativeInstallationAllowed, pushEndpointAllowed, pushTemplateFor, sendOneApns, templateFor } from "../api/notifications-dispatch.js";
import { siblingIdentityIn } from "../scripts/lib/sibling-deny-list.mjs";
// The handler reaches only an approved backend (api/_lib/providerBoundary.js).
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));

const SUPABASE_URL = "https://project.supabase.co";
// Assembled rather than written out so a scanner cannot mistake a fixture for a
// real credential. At least CRON_SECRET_MIN_LENGTH (32) characters: the
// dispatcher shares the intake and purge floor, so a shorter fixture would be
// rejected by the authorization gate before any test reached its subject.
const SECRET = ["cron", "fixture", "value", "long", "enough", "to", "authorize"].join("-");
// Long enough to look plausible, short enough to fail the 32-character floor.
const WEAK_SECRET = ["cron", "fixture", "value"].join("-");
// A SAMPLE-style bearer from the sibling product's separate push path. Union
// Ground has no SAMPLE dispatch, so this must authorize nothing anywhere.
const SAMPLE_SECRET = ["sample", "notification", "dispatch", "secret", "value"].join("-");

// The claim size a fresh invocation can finish under DISPATCH_BUDGETS, written
// out here so the test fails loudly if the budget changes.
const EMAIL_FULL_BUDGET_LIMIT = 48;
const PUSH_FULL_BUDGET_LIMIT = 4;
const VAPID_PUBLIC = "B".repeat(87);
const NATIVE_TOKEN = "fcm-token-" + "x".repeat(64);
const NATIVE_HASH = "a".repeat(64);
const NATIVE_INSTALLATION_ID = "2a2e0fab-98a1-4d60-a07f-a7283c85d532";
const fcmKeyPair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const apnsKeyPair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });

// Sentinels that must never appear in anything sent to a provider. The claim
// RPC does not return title/body at all, so these are planted ON the claimed
// rows: if the dispatcher ever starts reading member text, they show up here.
const SECRET_TITLE = "GRIEVANCE-9931-HOSTILE-TITLE";
const SECRET_BODY = "member-private-body-do-not-send";

function makeRequest(method = "POST", token = SECRET) {
  return { method, headers: token === null ? {} : { authorization: `Bearer ${token}` } };
}

function makeSampleRequest(method = "POST", token = SAMPLE_SECRET, extraHeaders = {}) {
  return {
    method,
    headers: {
      host: "unionground.invalid",
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      ...extraHeaders,
    },
  };
}

function makeResponse() {
  const out = { status: 0, headers: {}, body: null };
  return {
    out,
    status(code) { out.status = code; return this; },
    setHeader(k, v) { out.headers[k] = v; },
    end(payload) { out.body = JSON.parse(payload); },
  };
}

function claimedEmailRow(overrides = {}) {
  return {
    deliveryId: "d1", attempt: 1, leaseEpoch: 1, kind: "cases", lang: "en",
    email: "member@example.com", subscriptions: null,
    title: SECRET_TITLE, body: SECRET_BODY,
    ...overrides,
  };
}

function claimedPushRow(overrides = {}) {
  return {
    deliveryId: "p1", attempt: 1, leaseEpoch: 1, kind: "events", lang: "en", email: null,
    subscriptions: [claimedWebSubscription()],
    title: SECRET_TITLE, body: SECRET_BODY,
    ...overrides,
  };
}

function claimedWebSubscription(overrides = {}) {
  const subscription = {
    endpoint: "https://fcm.googleapis.com/x/1",
    p256dh: "k",
    auth: "a",
    ...overrides,
  };
  return {
    ...subscription,
    targetKey: overrides.targetKey
      ?? `web:${createHash("sha256").update(subscription.endpoint).digest("hex")}`,
  };
}

function claimedNativeInstallation(overrides = {}) {
  const installation = {
    installationId: NATIVE_INSTALLATION_ID,
    provider: "fcm",
    environment: "production",
    token: NATIVE_TOKEN,
    tokenHash: NATIVE_HASH,
    sessionHandle: "c".repeat(64),
    ...overrides,
  };
  return {
    ...installation,
    targetKey: overrides.targetKey ?? `native:${String(installation.installationId).toLowerCase()}`,
  };
}

function configureFcm(prefix = "") {
  vi.stubEnv(`${prefix}FCM_SERVICE_ACCOUNT_JSON`, JSON.stringify({
    project_id: "example-fixture-fcm",
    client_email: "push@example-fixture-fcm.iam.gserviceaccount.com",
    private_key: fcmKeyPair.privateKey.export({ type: "pkcs8", format: "pem" }),
  }));
}

// One place that decides what every outbound call returns, so a test only has
// to declare the part it cares about.
// PostgREST answers a DELETE whose filter matched nothing with the same 2xx it
// uses for a real delete; only the count in Content-Range tells them apart. The
// default here is a real single-row delete, and `pruneCount` is how a test asks
// for the no-op case.
function deleteResponse(count) {
  return {
    ok: true,
    status: 204,
    headers: new Headers({ "content-range": `*/${count}` }),
  };
}

function installFetch({ accountNotices = [], emailClaims = [], pushClaims = [], resend, eventEmail, recordFails = false, expireFails = false, contractRemindersFail = false, linkQueueFails = false, pruneStatus, pruneCount = 1, nativeAuthorize = true, nativePrune = true, stalePruned = 0, stalePruneFails = false, fcm, health, onRpc, sendCheck = "send" } = {}) {
  const calls = { rpc: [], resend: [], deletes: [], oauth: [], fcm: [] };
  let emailIndex = 0;
  let pushIndex = 0;

  const fetchMock = vi.fn(async (url, init) => {
    const target = String(url);
    if (target.includes("/rest/v1/rpc/")) {
      const name = target.split("/rest/v1/rpc/")[1];
      const body = JSON.parse(init.body);
      calls.rpc.push({ name, body, target });
      const override = onRpc?.(name, body);
      if (name === "drain_collective_action_notices") {
        return override ?? { ok: true, status: 200, text: async () => "0" };
      }
      if (name === "drain_waiting_notification_deliveries") {
        return override ?? { ok: true, status: 200, text: async () => "0" };
      }
      if (name === "queue_contract_expiry_reminders") {
        if (contractRemindersFail) return { ok: false, status: 500, text: async () => "" };
        return { ok: true, status: 200, text: async () => JSON.stringify({ profiles: 0, queued: 0 }) };
      }
      if (name === "claim_account_notice_mail") {
        if (accountNotices instanceof Error) return { ok: false, status: 503, text: async () => "" };
        return { ok: true, status: 200, text: async () => JSON.stringify(body.p_limit === 0 ? [] : accountNotices) };
      }
      if (name === "queue_sign_in_method_linked_notices") {
        if (linkQueueFails) return { ok: false, status: 503, text: async () => "" };
        return { ok: true, status: 200, text: async () => "0" };
      }
      if (name === "prepare_account_notice_mail") {
        return { ok: true, status: 200, text: async () => JSON.stringify(body.p_request) };
      }
      if (name === "complete_account_notice_mail") {
        return { ok: true, status: 200, text: async () => "true" };
      }
      if (name === "expire_notification_deliveries") {
        if (expireFails) return { ok: false, status: 500, text: async () => "" };
        return { ok: true, status: 200, text: async () => JSON.stringify({ expired: 0, exhausted: 0, ineligible: 0 }) };
      }
      if (name === "claim_notification_deliveries") {
        const queue = body.p_channel === "email" ? emailClaims : pushClaims;
        const index = body.p_channel === "email" ? emailIndex++ : pushIndex++;
        // A function entry builds its rows from the requested limit, so a test
        // can hand back exactly a full claim without restating the arithmetic.
        const rows = typeof queue[index] === "function" ? queue[index](body.p_limit) : queue[index];
        return { ok: true, status: 200, text: async () => JSON.stringify(rows ?? []) };
      }
      if (name === "get_event_notification_email") {
        if (typeof eventEmail === "function") return eventEmail(body);
        return { ok: true, status: 200, text: async () => JSON.stringify(eventEmail ?? {
          status: "generic", deliveryId: body.p_delivery_id, attempt: body.p_attempt,
          leaseEpoch: body.p_lease_epoch, email: body.p_email, lang: "en",
        }) };
      }
      if (name === "record_notification_delivery_results") {
        if (recordFails) return { ok: false, status: 503, text: async () => "" };
        return { ok: true, status: 200, text: async () => JSON.stringify({ applied: body.p_results.length, ignored: 0 }) };
      }
      if (name === "prune_stale_native_push_installations") {
        if (stalePruneFails) return { ok: false, status: 503, text: async () => "" };
        return { ok: true, status: 200, text: async () => JSON.stringify(stalePruned) };
      }
      if (name === "check_notification_send") {
        if (typeof sendCheck === "function") return sendCheck(body);
        return { ok: true, status: 200, text: async () => JSON.stringify(sendCheck) };
      }
      if (name === "authorize_native_push_dispatch") {
        if (typeof nativeAuthorize === "function") return nativeAuthorize(body);
        return { ok: true, status: 200, text: async () => JSON.stringify(nativeAuthorize) };
      }
      if (name === "prune_native_push_installation") {
        return { ok: true, status: 200, text: async () => JSON.stringify(nativePrune) };
      }
      if (name === "get_notification_dispatch_health") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(health ?? { queue: { pending_email: 0, pending_push: 0 } }),
        };
      }
      throw new Error(`unexpected rpc ${name}`);
    }
    if (new URL(target).hostname === "api.resend.com") {
      calls.resend.push({ init, payload: JSON.parse(init.body) });
      if (typeof resend === "function") return resend(calls.resend.length - 1);
      // One request per delivery, so the response is a single object.
      return resend ?? { ok: true, status: 200, text: async () => JSON.stringify({ id: "re-1" }) };
    }
    if (target === "https://oauth2.googleapis.com/token") {
      calls.oauth.push({ init });
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: "oauth-" + "z".repeat(48) }),
      };
    }
    if (target.includes("fcm.googleapis.com/v1/projects/")) {
      calls.fcm.push({ init, payload: JSON.parse(init.body) });
      if (typeof fcm === "function") return fcm(calls.fcm.length - 1);
      return fcm ?? { ok: true, status: 200, json: async () => ({ name: "message-1" }) };
    }
    if (target.includes("member_push_subscriptions")) {
      calls.deletes.push({ target, init });
      return pruneStatus ?? deleteResponse(pruneCount);
    }
    throw new Error(`unexpected fetch ${target}`);
  });

  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

async function run(request = makeRequest()) {
  const response = makeResponse();
  await handler(request, response);
  return response.out;
}

// Email sends are paced (DISPATCH_BUDGETS.emailRequestsPerSecond), so a test
// with more than a handful of sends runs the pacing sleeps on fake timers.
async function runPaced(request = makeRequest()) {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  try {
    const pending = run(request);
    await vi.runAllTimersAsync();
    return await pending;
  } finally {
    vi.useRealTimers();
  }
}

const rpcNames = (calls) => calls.rpc.map((c) => c.name);
const recordBody = (calls) => calls.rpc.find((c) => c.name === "record_notification_delivery_results").body.p_results;

beforeEach(() => {
  vi.clearAllMocks();
  // Never inherit ambient configuration: a CI box with RESEND_API_KEY set would
  // silently take a different branch than the one under test. stubEnv rather
  // than assignment/delete so afterEach can put the real environment back —
  // vitest reuses a worker across files, and a leaked fake service-role key or
  // a deleted provider variable makes a LATER file order-dependent.
  for (const key of ["RESEND_API_KEY", "NOTIFY_FROM_ADDRESS", "NOTIFY_APP_URL", "NOTIFY_KILL_SWITCH", "SAMPLE_NOTIFY_KILL_SWITCH", "VITE_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_CONTACT", "APNS_TEAM_ID", "APNS_KEY_ID", "APNS_PRIVATE_KEY", "APNS_BUNDLE_ID", "FCM_SERVICE_ACCOUNT_JSON"]) {
    vi.stubEnv(key, undefined);
  }
  vi.stubEnv("CRON_SECRET", SECRET);
  for (const key of ["APNS_TEAM_ID", "APNS_KEY_ID", "APNS_PRIVATE_KEY", "APNS_BUNDLE_ID", "FCM_SERVICE_ACCOUNT_JSON"]) {
    vi.stubEnv(`SAMPLE_${key}`, undefined);
  }
  vi.stubEnv("VITE_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", `sb_publishable_${"p".repeat(40)}`);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-value");
  vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project");
  pushMock.sendNotification.mockResolvedValue({ statusCode: 201 });
  pushMock.setVapidDetails.mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("event email authorization boundary", () => {
  const reply = (body, overrides = {}) => ({
    ok: true, status: 200, text: async () => JSON.stringify({
      status: "authorized", deliveryId: body.p_delivery_id, attempt: body.p_attempt,
      leaseEpoch: body.p_lease_epoch, email: body.p_email, lang: "en",
      title: "<img src=x> & 'Member meeting'", startsAt: "2026-10-10T15:00:00+00:00",
      change: "rescheduled", timeZone: "America/New_York", ...overrides,
    }),
  });
  const enableEmail = () => {
    vi.stubEnv("RESEND_API_KEY", "resend-test-key");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "notices@example.invalid");
    vi.stubEnv("NOTIFY_APP_URL", "https://unionground.example.org/m");
  };

  it.each([
    ["en", "Event rescheduled", "October 10, 2026", "Open your Union Ground notifications to read the update."],
    ["es", "Evento reprogramado", "10 de octubre de 2026", "Abre tus notificaciones de Union Ground para leer el aviso."],
  ])("opens Notifications for an authorized event email in %s", async (lang, change, date, directions) => {
    enableEmail();
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ kind: "events" })]], eventEmail: (body) => reply(body, { lang }) });
    await run();
    const authorization = calls.rpc.find((call) => call.name === "get_event_notification_email");
    expect(authorization.body).toEqual({ p_delivery_id: "d1", p_attempt: 1, p_lease_epoch: 1, p_email: "member@example.com" });
    expect(calls.resend).toHaveLength(1);
    const payload = calls.resend[0].payload;
    expect(payload.subject).toBe(`${change}: <img src=x> & 'Member meeting'`);
    expect(payload.text).toContain(date);
    expect(payload.html).toContain(`<html lang="${lang}">`);
    expect(payload.html).toContain("&lt;img src=x&gt; &amp; &#39;Member meeting&#39;");
    expect(payload.html).not.toContain("<img src=x>");
    expect(payload.html).toContain('href="https://unionground.example.org/m?notifications=1"');
    expect(payload.text).toContain("https://unionground.example.org/m?notifications=1");
    expect(payload.html).toContain(directions);
    expect(payload.text).toContain(directions);
    expect(JSON.stringify(payload)).not.toContain(SECRET_TITLE);
    expect(JSON.stringify(payload)).not.toContain(SECRET_BODY);
    expect(recordBody(calls)[0].status).toBe("sent");
  });

  it.each([
    { status: "refused" }, { deliveryId: "different" }, { attempt: 2 }, { leaseEpoch: 2 },
    { email: "someone@example.invalid" }, { title: "Meeting\nInjected: header" },
    { title: "x".repeat(121) }, { change: "private-summary" }, { startsAt: "infinity" },
    { status: "generic", attempt: 2 },
  ])("sends nothing for refused, stale or invalid projection %j", async (overrides) => {
    enableEmail();
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ kind: "events" })]], eventEmail: (body) => reply(body, overrides) });
    const out = await run();
    expect(calls.resend).toHaveLength(0);
    expect(recordBody(calls)[0].status).toBe("skipped");
    expect(out.body.email.providerAttemptedRows).toBe(0);
    expect(out.body.email.providerDown).toBe(false);
  });

  it("defers authorization errors without a generic fallback or a provider attempt", async () => {
    enableEmail();
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ kind: "events" })]], eventEmail: () => ({ ok: false, status: 503, text: async () => SECRET_BODY }) });
    const out = await run();
    expect(calls.resend).toHaveLength(0);
    expect(recordBody(calls)[0]).toMatchObject({ status: "deferred", error: "event email authorization unavailable" });
    expect(out.body.email.providerAttemptedRows).toBe(0);
    expect(out.body.email.providerDown).toBe(false);
    expect(JSON.stringify(out)).not.toContain(SECRET_BODY);
  });

  it("retries an ambiguous event send with identical provider parameters and key on a fresh lease", async () => {
    enableEmail();
    const calls = installFetch({
      emailClaims: [
        [claimedEmailRow({ kind: "events" })],
        [claimedEmailRow({ kind: "events", attempt: 2, leaseEpoch: 2, lang: "es" })], [],
      ],
      // The database has frozen these presentation fields; its new lease
      // binding still follows each claim, even after profile/event changes.
      eventEmail: (body) => reply(body),
      resend: (attempt) => {
        if (attempt === 0) throw new Error("ambiguous provider acceptance");
        return { ok: true, status: 200, text: async () => JSON.stringify({ id: "re-retry" }) };
      },
    });
    await run();
    await run();
    expect(calls.resend).toHaveLength(2);
    expect(calls.resend[1].init.body).toBe(calls.resend[0].init.body);
    expect(calls.resend[1].init.headers["Idempotency-Key"]).toBe(calls.resend[0].init.headers["Idempotency-Key"]);
    expect(calls.rpc.filter((call) => call.name === "get_event_notification_email").map((call) => call.body.p_lease_epoch)).toEqual([1, 2]);
  });

  it.each([
    ["en", "Event update", "Open your Union Ground notifications to read the update."],
    ["es", "Novedades sobre un evento", "Abre tus notificaciones de Union Ground para leer el aviso."],
  ])("opens Notifications from an authorized generic event email (%s)", async (lang, subject, directions) => {
    enableEmail();
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ kind: "events", eventTitle: SECRET_TITLE })]], eventEmail: (body) => reply(body, { status: "generic", lang, title: SECRET_TITLE }) });
    await run();
    expect(calls.resend).toHaveLength(1);
    const mail = calls.resend[0].payload;
    expect(mail.html).toContain('href="https://unionground.example.org/m?notifications=1"');
    expect(mail.text).toContain("https://unionground.example.org/m?notifications=1");
    expect(mail.subject).toBe(subject);
    expect(mail.text).toContain(directions);
    expect(JSON.stringify(mail)).not.toContain(SECRET_TITLE);
  });

  it("never requests event details for other email kinds or any push", async () => {
    enableEmail();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", VAPID_PUBLIC);
    vi.stubEnv("VAPID_PRIVATE_KEY", "private-vapid-key");
    vi.stubEnv("VAPID_CONTACT", "mailto:push@example.invalid");
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ eventTitle: SECRET_TITLE })]], pushClaims: [[claimedPushRow({ eventTitle: SECRET_TITLE })]] });
    await run();
    expect(rpcNames(calls)).not.toContain("get_event_notification_email");
    expect(calls.resend[0].payload.subject).toBe(TEMPLATES.cases.en.subject);
    expect(pushMock.sendNotification).toHaveBeenCalled();
    expect(JSON.stringify(pushMock.sendNotification.mock.calls)).not.toContain(SECRET_TITLE);
  });

  const NOTICE_ID = "30000000-0000-4000-8000-000000000003";

  it("runs the normal channels first, then sends a due recovery notice once under its row's key and marks it sent", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@example.invalid>");
    vi.stubEnv("NOTIFY_APP_URL", "https://app.unionground.test/m");
    const calls = installFetch({ accountNotices: [{ id: NOTICE_ID, notice: "recovery_code_used", attempt: 2, email: "member@example.invalid", lang: "es" }] });
    const out = await run();
    expect(out.status).toBe(200);
    const names = rpcNames(calls);
    expect(names.indexOf("claim_account_notice_mail")).toBeGreaterThan(names.lastIndexOf("claim_notification_deliveries"));
    expect(calls.rpc.filter((c) => c.name === "claim_account_notice_mail").map((c) => c.body)).toEqual([{ p_user_id: null, p_limit: 0 }, { p_user_id: null, p_limit: 10 }]);
    // #12460: recorded sign-in method links join the queue after retention and before the claim that sends,
    // at most one claim's worth a tick (ledger 1164).
    const accountCalls = calls.rpc.filter((c) => ["claim_account_notice_mail", "queue_sign_in_method_linked_notices"].includes(c.name)).map((c) => [c.name, c.body.p_limit]);
    expect(accountCalls).toEqual([["claim_account_notice_mail", 0], ["queue_sign_in_method_linked_notices", 10], ["claim_account_notice_mail", 10]]);
    expect(calls.resend).toHaveLength(1);
    expect(calls.resend[0].init.headers["Idempotency-Key"]).toBe(`account-notice-${NOTICE_ID}`);
    expect(calls.resend[0].payload.to).toEqual(["member@example.invalid"]);
    expect(calls.resend[0].payload.subject).toBe("Se usó un código de recuperación en tu cuenta de Union Ground");
    expect(calls.rpc.find((c) => c.name === "complete_account_notice_mail").body).toEqual({ p_id: NOTICE_ID, p_attempt: 2, p_sent: true });
  });

  // Ledger 1164: a link queue call that fails is seen before its links leave the two-day window.
  it("raises the private account-mail alert when the link queue call fails, and still sends due notices", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@example.invalid>");
    vi.stubEnv("NOTIFY_APP_URL", "https://app.unionground.test/m");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls = installFetch({
      accountNotices: [{ id: NOTICE_ID, notice: "recovery_code_used", attempt: 1, email: "member@example.invalid", lang: "en" }],
      linkQueueFails: true,
    });
    await run();
    const warnings = warn.mock.calls.flat().join("\n");
    expect(warnings).toContain('"kind":"sign_in_link_queue_failed"');
    expect(warnings).not.toContain('"kind":"recovery_notice_send_failed"');
    expect(calls.resend.filter((c) => String(c.init.headers["Idempotency-Key"]).startsWith("account-notice-"))).toHaveLength(1);
  });

  it("raises no link queue alert when the queue call goes through", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    installFetch();
    await run();
    expect(warn.mock.calls.flat().join("\n")).not.toContain("sign_in_link_queue_failed");
  });

  it("releases a row whose send the provider refused, for the next tick under the same key, and raises the alert", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@example.invalid>");
    vi.stubEnv("NOTIFY_APP_URL", "https://app.unionground.test/m");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls = installFetch({
      accountNotices: [{ id: NOTICE_ID, notice: "recovery_code_used", attempt: 3, email: "member@example.invalid", lang: "en" }],
      resend: { ok: false, status: 500, text: async () => "{}" },
    });
    await run();
    expect(calls.resend[0].init.headers["Idempotency-Key"]).toBe(`account-notice-${NOTICE_ID}`);
    expect(calls.rpc.find((c) => c.name === "complete_account_notice_mail").body).toEqual({ p_id: NOTICE_ID, p_attempt: 3, p_sent: false });
    expect(warn.mock.calls.flat().join("\n")).toContain('"kind":"recovery_notice_send_failed"');
  });

  // #9076: a push batch that runs to the end of the shared budget
  // cannot shrink the sweep below its reserved window.
  it("still claims and sends due notices after a push batch that used the whole invocation budget", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@example.invalid>");
    vi.stubEnv("NOTIFY_APP_URL", "https://app.unionground.test/m");
    let now = 7_000_000;
    const started = now;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const calls = installFetch({ accountNotices: [{ id: NOTICE_ID, notice: "recovery_code_used", attempt: 1, email: "member@example.invalid", lang: "en" }] });
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      const answer = await inner(url, init);
      // The last channel claim returns as the shared budget ends.
      if (String(url).endsWith("/claim_notification_deliveries")) now = started + DISPATCH_BUDGETS.invocationMs - 1_000;
      return answer;
    }));
    await run();
    expect(calls.rpc.filter((c) => c.name === "claim_account_notice_mail").map((c) => c.body.p_limit)).toEqual([0, 10]);
    expect(calls.resend.filter((c) => String(c.init.headers["Idempotency-Key"]).startsWith("account-notice-"))).toHaveLength(1);
    // Purge, link queue and claim (8 s each) plus one worst-case row (24 s) end by 278 s, inside maxDuration 300 s.
    expect(DISPATCH_BUDGETS.accountNoticeReserveMs).toBe(48_000);
    expect(DISPATCH_BUDGETS.invocationMs + DISPATCH_BUDGETS.accountNoticeReserveMs).toBeLessThanOrEqual(278_000);
  });

  // #9076: the purge never waits on the delivery time check.
  it("runs the seven-day purge even when no time is left for a claim", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@example.invalid>");
    vi.stubEnv("NOTIFY_APP_URL", "https://app.unionground.test/m");
    let now = 9_000_000;
    const started = now;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const calls = installFetch({ accountNotices: [{ id: NOTICE_ID, notice: "recovery_code_used", attempt: 1, email: "member@example.invalid", lang: "en" }] });
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      const answer = await inner(url, init);
      if (String(url).endsWith("/claim_notification_deliveries")) {
        now = started + DISPATCH_BUDGETS.invocationMs + DISPATCH_BUDGETS.accountNoticeReserveMs - 1_000;
      }
      return answer;
    }));
    await run();
    expect(calls.rpc.filter((c) => c.name === "claim_account_notice_mail").map((c) => c.body)).toEqual([{ p_user_id: null, p_limit: 0 }]);
    expect(calls.resend).toEqual([]);
  });

  // #9076: retention runs every tick, provider or not.
  it("still runs the seven-day purge, claiming and sending nothing, when no mail provider is configured", async () => {
    const calls = installFetch({ accountNotices: [{ id: NOTICE_ID, notice: "recovery_code_used", attempt: 1, email: "member@example.invalid", lang: "en" }] });
    await run();
    expect(calls.rpc.filter((c) => c.name === "claim_account_notice_mail").map((c) => c.body)).toEqual([{ p_user_id: null, p_limit: 0 }]);
    expect(calls.resend).toEqual([]);
  });

  // #9076: a claim that cannot be made is a mail failure too.
  it("raises the alert when the account-notice claim cannot be made", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@example.invalid>");
    vi.stubEnv("NOTIFY_APP_URL", "https://app.unionground.test/m");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    installFetch({ accountNotices: new Error("fake outage") });
    await run();
    expect(warn.mock.calls.flat().join("\n")).toContain('"kind":"recovery_notice_send_failed"');
  });

  // #9076: a mail outage that makes every account-notice
  // send take its full timeout neither starves email or push nor runs past
  // the sweep's own share.
  it("bounds the sweep to its share after the channels, so slow account-notice sends cannot starve email", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@example.invalid>");
    vi.stubEnv("NOTIFY_APP_URL", "https://app.unionground.test/m");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let now = 5_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const notices = Array.from({ length: 10 }, (_, index) => ({ id: `30000000-0000-4000-8000-0000000000${String(index).padStart(2, "0")}`, notice: "recovery_code_used", attempt: 1, email: "member@example.invalid", lang: "en" }));
    const calls = installFetch({
      accountNotices: notices,
      emailClaims: [[claimedEmailRow()]],
      resend: (index) => {
        if (String(calls.resend[index].init.headers["Idempotency-Key"]).startsWith("account-notice-")) {
          now += 8_000;
          return { ok: false, status: 504, text: async () => "{}" };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ id: "re-1" }) };
      },
    });
    const started = now;
    await run();
    const names = rpcNames(calls);
    expect(names.lastIndexOf("claim_notification_deliveries")).toBeLessThan(names.indexOf("claim_account_notice_mail"));
    expect(calls.resend.filter((c) => !String(c.init.headers["Idempotency-Key"]).startsWith("account-notice-"))).toHaveLength(1);
    const noticeSends = calls.resend.filter((c) => String(c.init.headers["Idempotency-Key"]).startsWith("account-notice-"));
    // Each row's worst case is store + send + record (24 s) inside a 48 s share: rows start at +0, +8, +16, +24.
    expect(noticeSends).toHaveLength(4);
    expect(now - started).toBeLessThanOrEqual(DISPATCH_BUDGETS.accountNoticeMs);
  });
});

describe("authorization gates", () => {
  it("rejects methods other than GET and POST", async () => {
    installFetch();
    expect((await run(makeRequest("DELETE"))).status).toBe(405);
  });

  it("rejects a wrong bearer", async () => {
    installFetch();
    expect((await run(makeRequest("POST", "wrong"))).status).toBe(401);
  });

  it("rejects a missing authorization header", async () => {
    installFetch();
    expect((await run(makeRequest("POST", null))).status).toBe(403);
  });

  it("refuses everything when CRON_SECRET is unset rather than allowing all", async () => {
    vi.stubEnv("CRON_SECRET", undefined);
    installFetch();
    expect((await run(makeRequest("POST", ""))).status).toBe(403);
  });

  // This endpoint can mail every member in the chapter, and it used to accept
  // any non-empty CRON_SECRET while the far narrower intake endpoint demanded
  // 32 characters — the weakest guard on the most powerful surface. One floor
  // governs all three now, so a correctly-presented weak secret still fails.
  it("refuses a correct but under-strength CRON_SECRET as a configuration fault", async () => {
    vi.stubEnv("CRON_SECRET", WEAK_SECRET);
    const calls = installFetch();
    expect((await run(makeRequest("POST", WEAK_SECRET))).status).toBe(503);
    expect(calls.rpc).toHaveLength(0);
  });

  it("does not touch the database before authorizing", async () => {
    const calls = installFetch();
    await run(makeRequest("POST", "wrong"));
    expect(calls.rpc).toHaveLength(0);
  });

  it("honours the static fail-safe on the documented value", async () => {
    vi.stubEnv("NOTIFY_KILL_SWITCH", "1");
    const calls = installFetch();
    const out = await run();
    expect(out.status).toBe(200);
    expect(out.body.disabled).toBe(true);
    expect(calls.rpc.map((call) => [call.name, call.body])).toEqual([
      ["drain_collective_action_notices", {}], ["claim_account_notice_mail", { p_user_id: null, p_limit: 0 }],
    ]);
    expect(calls.rpc.every(call => call.target.startsWith(`${SUPABASE_URL}/`))).toBe(true);
    expect(calls.resend).toHaveLength(0);
  });

  it("keeps the fail-safe answer without a database call when the database is not configured", async () => {
    vi.stubEnv("NOTIFY_KILL_SWITCH", "1");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", undefined);
    const calls = installFetch();
    const out = await run();
    expect(out).toMatchObject({ status: 200, body: { disabled: true } });
    expect(calls.rpc).toHaveLength(0);
  });

  it("ignores an undocumented kill-switch value instead of silently disabling delivery", async () => {
    vi.stubEnv("NOTIFY_KILL_SWITCH", "true");
    const calls = installFetch();
    const out = await run();
    expect(out.body.disabled).toBeUndefined();
    expect(rpcNames(calls)).toContain("expire_notification_deliveries");
  });

  it("returns 503 when the database is not configured", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", undefined);
    installFetch();
    expect((await run()).status).toBe(503);
  });
});

// Union Ground has a separate SAMPLE push-only path selected by its demo host.
// Union Ground has no SAMPLE backend, so that path does not exist: a SAMPLE
// bearer authorizes nothing on any host, and SAMPLE credentials never reach the
// production cron.
describe("no SAMPLE dispatch", () => {
  it("does not make SAMPLE native credentials available to the production cron", async () => {
    configureFcm("SAMPLE_");
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", undefined);
    const calls = installFetch();
    const out = await run();
    expect(out.body.push.configured).toBe(false);
    expect(calls.fcm).toHaveLength(0);
    expect(calls.oauth).toHaveLength(0);
    expect(rpcNames(calls)).not.toContain("prune_stale_native_push_installations");
  });

  it.each(["demo.unionground.invalid", "unionground.invalid", "localhost"])("refuses the SAMPLE bearer on %s before touching any backend", async (host) => {
    vi.stubEnv("SAMPLE_NOTIFICATION_DISPATCH_SECRET", SAMPLE_SECRET);
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", VAPID_PUBLIC);
    vi.stubEnv("VAPID_PRIVATE_KEY", "private-value");
    vi.stubEnv("VAPID_CONTACT", "mailto:alerts@example.invalid");
    const calls = installFetch({ pushClaims: [[claimedPushRow()]] });
    const out = await run(makeSampleRequest("POST", SAMPLE_SECRET, { host }));
    expect(out.status).toBe(401);
    expect(out.body).not.toHaveProperty("surface");
    expect(calls.rpc).toHaveLength(0);
    expect(pushMock.sendNotification).not.toHaveBeenCalled();
  });

  it("serves a genuine cron request on the one Union Ground backend whatever the host", async () => {
    const calls = installFetch();
    const out = await run({ method: "GET", headers: { host: "demo.unionground.invalid", authorization: `Bearer ${SECRET}`, "x-vercel-cron": "1" } });
    expect(out.body).not.toHaveProperty("surface");
    expect(rpcNames(calls)).toContain("expire_notification_deliveries");
    expect(calls.rpc.every((call) => call.target.startsWith(SUPABASE_URL))).toBe(true);
  });
});

describe("expiry sweep", () => {
  it("runs every tick even with no provider configured", async () => {
    const calls = installFetch();
    const out = await run();
    expect(rpcNames(calls)).toContain("expire_notification_deliveries");
    // No provider at all is a misconfiguration, not a success.
    expect(out.status).toBe(503);
  });

  it("reports a failure as non-2xx so the cron result is not a false green", async () => {
    installFetch({ expireFails: true });
    const out = await run();
    expect(out.status).toBe(500);
    expect(out.body.error).toContain("expire_notification_deliveries");
  });
});

describe("collective action inbox batches", () => {
  it.each([["PGRST202", 200], ["42883", 200], ["unknown", 500]])("tolerates only an absent RPC during rollout (%s)", async (code, status) => {
    vi.stubEnv("RESEND_API_KEY", "resend-value");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@unionground.test>");
    vi.stubEnv("NOTIFY_APP_URL", "https://unionground.example.org/m");
    installFetch({ onRpc(name) {
      if (name === "drain_collective_action_notices") return { ok: false, status: 404, text: async () => JSON.stringify({ code }) };
    } });
    expect((await run()).status).toBe(status);
  });

  it("drains a thousand keys and continues past partial batches before claiming deliveries", async () => {
    vi.stubEnv("RESEND_API_KEY", "resend-value");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@unionground.test>");
    vi.stubEnv("NOTIFY_APP_URL", "https://unionground.example.org/m");
    const replies = [12, ...Array(39).fill(25), 13, 0];
    const calls = installFetch({ onRpc(name) {
      if (name === "drain_collective_action_notices") return { ok: true, status: 200, text: async () => String(replies.shift()) };
    } });
    await run();
    const names = rpcNames(calls);
    expect(names.filter(name => name === "drain_collective_action_notices")).toHaveLength(42);
    expect(names.lastIndexOf("drain_collective_action_notices")).toBeLessThan(names.indexOf("claim_notification_deliveries"));
  });

  it("reaches live keys behind 300 stale and 25 deferred keys in one tick, then stops on empty", async () => {
    vi.stubEnv("NOTIFY_KILL_SWITCH", "1");
    const batches = [...Array(12).fill("retired"), "deferred", "live"];
    const processed = [];
    const calls = installFetch({ onRpc(name) {
      if (name !== "drain_collective_action_notices") return;
      const batch = batches.shift();
      if (batch) processed.push(batch);
      return { ok: true, status: 200, text: async () => batch ? "25" : "0" };
    } });
    expect(await run()).toMatchObject({ status: 200, body: { disabled: true } });
    expect(processed.at(-1)).toBe("live");
    expect(rpcNames(calls).filter(name => name === "drain_collective_action_notices")).toHaveLength(15);
    expect(rpcNames(calls)).not.toContain("claim_notification_deliveries");
  });

  it("leaves time for delivery when new inbox work keeps arriving", async () => {
    vi.stubEnv("RESEND_API_KEY", "resend-value");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@unionground.test>");
    vi.stubEnv("NOTIFY_APP_URL", "https://unionground.example.org/m");
    let now = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const calls = installFetch({ onRpc(name) {
      if (name === "drain_collective_action_notices") {
        now += 8_000;
        return { ok: true, status: 200, text: async () => "25" };
      }
    } });
    await run();
    expect(rpcNames(calls).filter(name => name === "drain_collective_action_notices")).toHaveLength(3);
    expect(rpcNames(calls)).toContain("claim_notification_deliveries");
  });

  it("reports a failed drain without sending while outbound is off", async () => {
    vi.stubEnv("NOTIFY_KILL_SWITCH", "1");
    const calls = installFetch({ onRpc(name) {
      if (name === "drain_collective_action_notices") return { ok: true, status: 200, text: async () => "null" };
    } });
    const out = await run();
    expect(out).toMatchObject({ status: 500, body: { disabled: true, error: "drain_collective_action_notices-failed" } });
    expect(rpcNames(calls)).not.toContain("claim_notification_deliveries");
    expect(rpcNames(calls)).toContain("claim_account_notice_mail");
  });

  it("reports a lost batch reply without retrying or blocking unrelated mail", async () => {
    vi.stubEnv("RESEND_API_KEY", "resend-value");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@unionground.test>");
    vi.stubEnv("NOTIFY_APP_URL", "https://unionground.example.org/m");
    const calls = installFetch({ emailClaims: [[claimedEmailRow()]], onRpc(name) {
      if (name === "drain_collective_action_notices") throw new Error("lost reply");
    } });
    expect(await run()).toMatchObject({ status: 500, body: { error: "drain_collective_action_notices-failed" } });
    expect(rpcNames(calls).filter(name => name === "drain_collective_action_notices")).toHaveLength(1);
    expect(calls.resend).toHaveLength(1);
  });
});

// #14781: a large send leaves its email and push in a list. The run makes them
// 200 lines at a time and must not take a short claim for the end of the work.
describe("deliveries that are still to be made", () => {
  const LIST = "drain_waiting_notification_deliveries";
  const reply = (value) => ({ ok: true, status: 200, text: async () => JSON.stringify(value) });
  // A list of `lines` people, one in twenty with email switched on.
  function installList({ lines, cost = 0, clock = null }) {
    const state = { lines, queue: 0, sent: 0, calls: 0 };
    const calls = installFetch({ onRpc(name) {
      if (name !== LIST) return undefined;
      state.calls += 1;
      const taken = Math.min(200, state.lines);
      state.lines -= taken;
      state.queue += Math.floor(taken / 20);
      if (clock) clock.now += cost;
      return reply(taken);
    }, emailClaims: new Proxy([], { get: () => (limit) => {
      const rows = Math.min(limit, state.queue);
      state.queue -= rows;
      return Array.from({ length: rows }, () => claimedEmailRow({ deliveryId: `list-${state.sent += 1}` }));
    } }) });
    return { state, calls };
  }
  const configureEmail = () => {
    vi.stubEnv("RESEND_API_KEY", "resend-value");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@unionground.test>");
    vi.stubEnv("NOTIFY_APP_URL", "https://unionground.example.org/m");
  };
  const configurePush = () => {
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", VAPID_PUBLIC);
    vi.stubEnv("VAPID_PRIVATE_KEY", "private-value");
    vi.stubEnv("VAPID_CONTACT", "mailto:alerts@example.org");
  };

  it("makes and sends a whole list of 5,000 in one run although every claim comes back short", async () => {
    configureEmail();
    configurePush();
    const { state, calls } = installList({ lines: 5000 });
    const out = await runPaced();
    expect(out.status).toBe(200);
    expect(state).toMatchObject({ lines: 0, queue: 0 });
    expect(calls.resend).toHaveLength(250);
    expect(out.body.email).toMatchObject({ claimed: 250, sent: 250 });
  });

  it("ends at once when the list is empty: one claim a channel and nothing more", async () => {
    configureEmail();
    configurePush();
    const { state, calls } = installList({ lines: 0 });
    expect((await run()).status).toBe(200);
    expect(rpcNames(calls).filter((name) => name === "claim_notification_deliveries")).toHaveLength(2);
    expect(state.calls).toBeLessThanOrEqual(2);
  });

  it.each([["PGRST202", 200, 1], ["42883", 200, 1], ["unknown", 500, 1]])("runs as before while the function does not exist (%s)", async (code, status, sent) => {
    configureEmail();
    const calls = installFetch({ emailClaims: [[claimedEmailRow()]], onRpc(name) {
      if (name === LIST) return { ok: false, status: 404, text: async () => JSON.stringify({ code }) };
      return undefined;
    } });
    expect((await run()).status).toBe(status);
    expect(calls.resend).toHaveLength(sent);
    expect(rpcNames(calls).filter((name) => name === LIST)).toHaveLength(1);
  });

  it("stops while there is still time to finish when the list never ends", async () => {
    configureEmail();
    const clock = { now: 0 };
    vi.spyOn(Date, "now").mockImplementation(() => clock.now);
    const { state } = installList({ lines: 1_000_000, cost: 1_000, clock });
    const out = await runPaced();
    expect(out.status).toBe(200);
    expect(state.lines).toBeGreaterThan(0);
    // The email channel keeps the end of the run for sending and recording.
    expect(clock.now).toBeGreaterThan(60_000);
    expect(clock.now).toBeLessThan(DISPATCH_BUDGETS.invocationMs - DISPATCH_BUDGETS.emailRowWorstCaseMs);
  });

  it("leaves the save queue free as long as the last call held it, and never calls twice at once", async () => {
    configureEmail();
    configurePush();
    let open = 0;
    let most = 0;
    const gaps = [];
    let ended = null;
    let left = 3;
    installFetch({ onRpc(name) {
      if (name !== LIST) return undefined;
      open += 1;
      most = Math.max(most, open);
      if (ended !== null) gaps.push(performance.now() - ended);
      return { ok: true, status: 200, text: async () => {
        await new Promise((resolve) => { setTimeout(resolve, 60); });
        open -= 1;
        ended = performance.now();
        return left-- > 0 ? "200" : "0";
      } };
    } });
    expect((await run()).status).toBe(200);
    expect(most).toBe(1);
    expect(gaps.length).toBeGreaterThanOrEqual(3);
    for (const gap of gaps.slice(0, 3)) expect(gap).toBeGreaterThanOrEqual(50);
  });
});

// #9507: the contract-end reminders are queued before delivery, so the same
// run sends them, and a failed queue is a failed run.
describe("contract-end reminders", () => {
  it("queues them every run, before any delivery is claimed", async () => {
    const calls = installFetch();
    const out = await run();
    const names = rpcNames(calls);
    expect(names.filter((name) => name === "queue_contract_expiry_reminders")).toHaveLength(1);
    const queuedAt = names.indexOf("queue_contract_expiry_reminders");
    expect(queuedAt).toBeGreaterThan(names.indexOf("expire_notification_deliveries"));
    const claimedAt = names.indexOf("claim_notification_deliveries");
    if (claimedAt >= 0) expect(queuedAt).toBeLessThan(claimedAt);
    expect(calls.rpc[queuedAt].body).toEqual({});
    expect(out.body.contractReminders).toEqual({ profiles: 0, queued: 0 });
  });

  it("reports a failed queue as non-2xx and still delivers what is already due", async () => {
    vi.stubEnv("RESEND_API_KEY", "resend-value");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@unionground.test>");
    vi.stubEnv("NOTIFY_APP_URL", "https://unionground.example.org/m");
    const calls = installFetch({ contractRemindersFail: true, emailClaims: [[claimedEmailRow()], []] });
    const out = await run();
    expect(out.status).toBe(500);
    expect(out.body.error).toContain("queue_contract_expiry_reminders");
    expect(calls.resend).toHaveLength(1);
  });

  it.each([
    ["contract.expiry.180", "en", "Your contract ends within six months"],
    ["contract.expiry.60", "es", "Tu contrato vence en menos de dos meses"],
  ])("emails a %s reminder in %s with its own subject and pushes only the generic text", (copyKey, lang, subject) => {
    const email = templateFor("general", lang, { copyKey });
    expect(email.subject).toBe(subject);
    expect(email.body).toMatch(lang === "es" ? /Perfil de la campaña/ : /Campaign profile/);
    expect(pushTemplateFor("general", lang, { copyKey }).subject)
      .toBe(lang === "es" ? "Algo requiere tu atención" : "Something needs your attention");
    expect(templateFor("general", lang, { copyKey, source: "peer" })).toBeNull();
  });
});

describe("email channel", () => {
  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "resend-value");
    vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@example.org>");
    vi.stubEnv("NOTIFY_APP_URL", "https://unionground.example.org/m");
  });

  // Union Ground has no provisioned domain, so the link in every email is
  // the owner-set NOTIFY_APP_URL or nothing: an unset or malformed value leaves
  // email unconfigured and nothing is claimed or mailed.
  it.each([
    ["unset", undefined],
    ["not https", "http://unionground.example.org/m"],
    ["the wrong path", "https://unionground.example.org/"],
    ["carrying a query", "https://unionground.example.org/m?x=1"],
    ["carrying credentials", "https://user:pass@unionground.example.org/m"],
  ])("leaves email unconfigured when NOTIFY_APP_URL is %s", async (_, value) => {
    vi.stubEnv("NOTIFY_APP_URL", value);
    const calls = installFetch({ emailClaims: [[claimedEmailRow()], []] });
    const out = await run();
    expect(out.body.email).toEqual({ configured: false });
    expect(calls.resend).toHaveLength(0);
    expect(calls.rpc.some((call) => call.name === "claim_notification_deliveries" && call.body.p_channel === "email")).toBe(false);
  });

  it("links the owner-set app URL and settings route in every email", async () => {
    const calls = installFetch({ emailClaims: [[claimedEmailRow()], []] });
    await run();
    const payload = calls.resend[0].payload;
    expect(payload.text).toContain("https://unionground.example.org/m");
    // The settings page is not a one-click unsubscribe, so no header claims it is.
    expect(payload.headers?.["List-Unsubscribe"]).toBeUndefined();
    expect(JSON.stringify(payload)).not.toMatch(/unionground\.net/i);
    expect(siblingIdentityIn(JSON.stringify(payload))).toEqual([]);
  });

  it("sends the generic per-kind template and records the provider id against the lease", async () => {
    const calls = installFetch({ emailClaims: [[claimedEmailRow()], []] });
    const out = await run();

    expect(out.status).toBe(200);
    expect(calls.resend).toHaveLength(1);
    const message = calls.resend[0].payload;
    expect(message.subject).toBe(TEMPLATES.cases.en.subject);
    expect(message.to).toEqual(["member@example.com"]);
    expect(message.text).toContain(TEMPLATES.cases.en.body);
    expect(message.html).toContain("ISSUE UPDATE");
    expect(message.html).toContain('href="https://unionground.example.org/m?notifications=1"');
    expect(message.text).toContain("Open Union Ground: https://unionground.example.org/m?notifications=1");
    expect(message.html).toContain('href="https://unionground.example.org/m/settings/notifications"');
    expect(message.html).toContain('src="https://unionground.example.org/design/email-logo.png"');
    expect(recordBody(calls)).toEqual([
      { deliveryId: "d1", attempt: 1, leaseEpoch: 1, status: "sent", providerMessageId: "re-1", error: null },
    ]);
  });

  it.each([
    ["en", "Open your Union Ground notifications to read it."],
    ["es", "Abre tus notificaciones de Union Ground para leer el aviso."],
  ])("sends a case update to Notifications without assuming which hat is open (%s)", async (lang, directions) => {
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ kind: "cases", lang })], []] });
    expect((await run()).status).toBe(200);
    const message = calls.resend[0].payload;
    expect(message.text).toContain(directions);
    expect(message.html).toContain('href="https://unionground.example.org/m?notifications=1"');
    expect(message.text).toContain("https://unionground.example.org/m?notifications=1");
    expect(message.text).not.toContain("https://unionground.example.org/m/cases");
  });

  it.each([
    ["en", "Notification settings"],
    ["es", "Ajustes de notificaciones"],
  ])("links to notification settings without advertising an unsubscribe action in %s", async (lang, label) => {
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ lang })], []] });
    expect((await run()).status).toBe(200);
    const mail = calls.resend[0].payload;
    expect(mail.html).toContain('href="https://unionground.example.org/m/settings/notifications"');
    expect(mail.html).toContain(`>${label}</a>`);
    expect(mail.text).toContain(`${label}: https://unionground.example.org/m/settings/notifications`);
    expect(mail.headers?.["List-Unsubscribe"]).toBeUndefined();
    expect(mail.headers?.["List-Unsubscribe-Post"]).toBeUndefined();
  });

  it.each([
    ["deadlines", "/m?notifications=1", "/m?notifications=1", "notifications"],
    ["cases", "/m?notifications=1", "/m?notifications=1", "notifications"],
    ["forms", "/m?notifications=1", "/m?notifications=1", "notifications"],
    ["votes", "/m?notifications=1", "/m?notifications=1", "notifications"],
    ["events", "/m?notifications=1", "/m?notifications=1", "notifications"],
    ["tasks", "/m?notifications=1", "/m?notifications=1", "notifications"],
    ["appointments", "/m?notifications=1", "/m?notifications=1", "notifications"],
    ["messages", "/m?notifications=1", "/m?notifications=1", "notifications"],
    ["workload", "/m/workload", "/m?notifications=1", "notifications"],
  ])("puts a usable destination on %s email, web push and FCM", async (kind, emailPath, webPath, nativeScreen) => {
    configureFcm();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", VAPID_PUBLIC);
    vi.stubEnv("VAPID_PRIVATE_KEY", "private-vapid-key");
    vi.stubEnv("VAPID_CONTACT", "mailto:push@example.invalid");
    const delivery = { kind, event: kind === "workload" ? "reminder" : null };
    const pushRow = claimedPushRow({ ...delivery, nativeInstallations: [claimedNativeInstallation()] });
    const calls = installFetch({
      emailClaims: [[claimedEmailRow(delivery)], []],
      pushClaims: [[pushRow], []],
    });
    expect((await run()).status).toBe(200);
    const message = calls.resend[0].payload;
    expect(message.html).toContain(`href="https://unionground.example.org${emailPath}"`);
    expect(message.text).toContain(`Open Union Ground: https://unionground.example.org${emailPath}`);
    expect(JSON.parse(pushMock.sendNotification.mock.calls[0][1]).url).toBe(webPath);
    expect(calls.fcm[0].payload.message.data).toEqual({
      screen: nativeScreen,
      ...(kind === "messages" ? { channel_delivery_id: pushRow.deliveryId } : {}),
    });
  });

  it.each([
    ["en", "Your workplace log receipt is #a3f81c92."],
    ["es", "Tu comprobante del registro del lugar de trabajo es #a3f81c92."],
  ])("opens Workload history from a receipt email (%s)", async (lang, receipt) => {
    const calls = installFetch({ emailClaims: [[claimedEmailRow({
      kind: "workload", event: "receipt", receiptCode: "a3f81c92", lang,
    })], []] });
    expect((await run()).status).toBe(200);
    const mail = calls.resend[0].payload;
    expect(mail.html).toContain('href="https://unionground.example.org/m/workload/history"');
    expect(mail.text).toContain("https://unionground.example.org/m/workload/history");
    expect(mail.text).toContain(receipt);
  });

  it.each([
    ["en", "A deadline needs your attention", "One of your Union Ground deadlines needs attention. Open the app to review it."],
    ["es", "Un plazo requiere tu atención", "Uno de tus plazos en Union Ground requiere atención. Abre la app para revisarlo."],
  ])("opens Activity from a deadline push without a known recipient role (%s)", async (lang, title, body) => {
    configureFcm();
    const calls = installFetch({ pushClaims: [[claimedPushRow({
      kind: "deadlines", copyKey: null, lang, subscriptions: [], nativeInstallations: [claimedNativeInstallation()],
    })], []] });
    expect((await run()).status).toBe(200);
    expect(calls.fcm).toHaveLength(1);
    const { notification, data } = calls.fcm[0].payload.message;
    expect(notification).toEqual({ title, body });
    expect(data).toEqual({ screen: "notifications" });
  });

  it.each([
    ["en", "An update about a form", "Open your Union Ground notifications to read the update."],
    ["es", "Novedades sobre un formulario", "Abre tus notificaciones de Union Ground para leer el aviso."],
  ])("opens Notifications from form email without assuming the recipient owns the form (%s)", async (lang, subject, directions) => {
    // The same claim kind covers form updates and invitations to co-sign.
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ kind: "forms", lang })], []] });
    expect((await run()).status).toBe(200);
    const mail = calls.resend[0].payload;
    expect(mail.subject).toBe(subject);
    expect(mail.text).toContain(directions);
    expect(mail.text).toContain("https://unionground.example.org/m?notifications=1");
    expect(mail.html).toContain('href="https://unionground.example.org/m?notifications=1"');
    expect(mail.text).not.toContain("https://unionground.example.org/m/forms");
  });

  it.each([
    ["en", "There’s an update about a one-on-one in Union Ground. Open your notifications to read it."],
    ["es", "Hay novedades sobre una reunión individual en Union Ground. Abre tus notificaciones para leer el aviso."],
  ])("opens Notifications from appointment email with no recipient role on the claim (%s)", async (lang, body) => {
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ kind: "appointments", copyKey: null, lang })], []] });
    expect((await run()).status).toBe(200);
    const mail = calls.resend[0].payload;
    expect(mail.html).toContain(body);
    expect(mail.text).toContain(body);
    expect(mail.html).toContain('href="https://unionground.example.org/m?notifications=1"');
    expect(mail.text).toContain("https://unionground.example.org/m?notifications=1");
    expect(mail.html).not.toMatch(/(?<![\w.-])unionground\.net\/m\/appointments/);
    expect(mail.text).not.toMatch(/(?<![\w.-])unionground\.net\/m\/appointments/);
    expect(JSON.stringify(mail)).not.toContain(SECRET_TITLE);
    expect(JSON.stringify(mail)).not.toContain(SECRET_BODY);
  });

  it.each([
    ["en", "An update on your campaign work", "There’s an update about a task in Union Ground. Open Notifications to read it.",
      "There’s an update about a task in Union Ground. Open the app to read it."],
    ["es", "Novedades en tu trabajo de la campaña", "Hay novedades sobre una tarea en Union Ground. Abre tus notificaciones para leer el aviso.",
      "Hay novedades sobre una tarea en Union Ground. Abre la app para leer el aviso."],
  ])("does not assume a task list changed in task email or push (%s)", async (lang, subject, mailBody, pushBody) => {
    configureFcm();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", VAPID_PUBLIC);
    vi.stubEnv("VAPID_PRIVATE_KEY", "private-vapid-key");
    vi.stubEnv("VAPID_CONTACT", "mailto:push@example.invalid");
    const task = { kind: "tasks", copyKey: null, lang };
    const calls = installFetch({
      emailClaims: [[claimedEmailRow(task)], []],
      pushClaims: [[claimedPushRow({ ...task, nativeInstallations: [claimedNativeInstallation()] })], []],
    });
    expect((await run()).status).toBe(200);
    const mail = calls.resend[0].payload;
    expect(mail.subject).toBe(subject);
    expect(mail.html).toContain(mailBody);
    expect(mail.text).toContain(mailBody);
    expect(mail.html).toContain('href="https://unionground.example.org/m?notifications=1"');
    expect(mail.text).toContain("https://unionground.example.org/m?notifications=1");
    expect(JSON.stringify(mail)).not.toContain(SECRET_TITLE);
    expect(JSON.stringify(mail)).not.toContain(SECRET_BODY);
    expect(JSON.parse(pushMock.sendNotification.mock.calls[0][1])).toEqual({
      title: subject, body: pushBody, url: "/m?notifications=1",
    });
    expect(calls.fcm[0].payload.message.notification).toEqual({ title: subject, body: pushBody });
    expect(calls.fcm[0].payload.message.data).toEqual({ screen: "notifications" });
  });

  it.each([
    ["en", "Open Union Ground to read the notice."],
    ["es", "Abre Union Ground para leer el aviso."],
  ])("opens the notice list from channel and private-message pushes in %s", async (lang, body) => {
    configureFcm();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", VAPID_PUBLIC);
    vi.stubEnv("VAPID_PRIVATE_KEY", "private-vapid-key");
    vi.stubEnv("VAPID_CONTACT", "mailto:push@example.invalid");
    const nativeInstallations = [claimedNativeInstallation()];
    // As in the live claim, no channel copy key or chapter reference is sent.
    const calls = installFetch({ pushClaims: [[
      claimedPushRow({ deliveryId: "channel", kind: "messages", lang, source: null, nativeInstallations }),
      claimedPushRow({ deliveryId: "peer", kind: "messages", lang, source: "peer", nativeInstallations }),
    ], []] });
    expect((await run()).status).toBe(200);
    const web = pushMock.sendNotification.mock.calls.map(([, payload]) => JSON.parse(payload));
    expect(web).toEqual([
      { title: TEMPLATES.messages[lang].subject, body, url: "/m?notifications=1" },
      expect.objectContaining({ url: "/m?notifications=1" }),
    ]);
    const native = calls.fcm.map(({ payload }) => payload.message);
    expect(native).toEqual([
      expect.objectContaining({ notification: { title: TEMPLATES.messages[lang].subject, body }, data: { screen: "notifications", channel_delivery_id: "channel" } }),
      expect.objectContaining({ data: { screen: "notifications" } }),
    ]);
  });

  it.each([
    ["en", "POLL", "VOTE", "VOTE OR POLL", "Open your Union Ground notifications to read the update.",
      "Open your Union Ground notifications to read the ballot update."],
    ["es", "ENCUESTA", "VOTACIÓN", "VOTACIÓN O ENCUESTA", "Abre tus notificaciones de Union Ground para leer el aviso.",
      "Abre tus notificaciones de Union Ground para leer el aviso sobre la votación."],
  ])("opens Notifications from ballot or poll email without assuming the reader's chapter in %s", async (lang, pollLabel, voteLabel, genericLabel, pollBody, ballotBody) => {
    const copyKeys = ["poll.results", "vote.opened", "vote.closing", "vote.results", null];
    const calls = installFetch({ emailClaims: [copyKeys.map((copyKey, index) => (
      claimedEmailRow({ deliveryId: `vote-${index}`, kind: "votes", lang, copyKey })
    )), []] });
    expect((await run()).status).toBe(200);
    const [poll, ...otherMail] = calls.resend.map(({ payload }) => payload);
    expect(otherMail).toHaveLength(4);
    expect(poll.html).toContain(`>${pollLabel}</span>`);
    expect(poll.html).toContain(pollBody);
    expect(poll.html).toContain('href="https://unionground.example.org/m?notifications=1"');
    expect(poll.text).toContain(pollBody);
    expect(poll.text).toContain("https://unionground.example.org/m?notifications=1");
    for (const ballot of otherMail.slice(0, 3)) {
      expect(ballot.html).toContain(`>${voteLabel}</span>`);
      expect(ballot.html).toContain('href="https://unionground.example.org/m?notifications=1"');
      expect(ballot.text).toContain("https://unionground.example.org/m?notifications=1");
      expect(ballot.html).toContain(ballotBody);
      expect(ballot.text).toContain(ballotBody);
    }
    const unclassified = otherMail[3];
    expect(unclassified.html).toContain(`>${genericLabel}</span>`);
    expect(unclassified.html).toContain('href="https://unionground.example.org/m?notifications=1"');
    expect(unclassified.text).toContain("https://unionground.example.org/m?notifications=1");
  });

  it.each([
    ["votes", "en", "An update about a vote or poll", "There’s an update about a vote or poll in Union Ground. Open the app for details."],
    ["votes", "es", "Novedades sobre una votación o encuesta", "Hay novedades sobre una votación o encuesta en Union Ground. Abre la app para ver los detalles."],
    ["messages", "en", "An update from a campaign channel", "Open your Union Ground notifications to read the update."],
    ["messages", "es", "Novedades en un canal de la campaña", "Abre tus notificaciones de Union Ground para leer el aviso."],
  ])("sends neutral %s copy in %s", async (kind, lang, subject, body) => {
    // With no validated copy key, the template cannot assume a specific event.
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ kind, lang })], []] });
    expect((await run()).status).toBe(200);
    expect(calls.resend[0].payload).toMatchObject({ subject, text: expect.stringContaining(body) });
  });

  it.each([
    ["en", "Open your Union Ground notifications to read the update.", "Open your Union Ground notifications to read the reminder."],
    ["es", "Abre tus notificaciones de Union Ground para leer el aviso.", "Abre tus notificaciones de Union Ground para leer el recordatorio."],
  ])("opens Notifications from chapter-channel email in %s, even without a selected chapter", async (lang, body, reminderBody) => {
    const copyKeys = ["channel.post", "channel.mention", "channel.here", "channel.keyword", null, "channel.unknown"];
    const calls = installFetch({ emailClaims: [[
      ...copyKeys.map((copyKey) => claimedEmailRow({ deliveryId: copyKey ?? "legacy", kind: "messages", lang, copyKey })),
      claimedEmailRow({ deliveryId: "reminder.here", kind: "messages", lang, copyKey: "reminder.here" }),
      claimedEmailRow({ deliveryId: "peer", kind: "messages", lang, source: "peer", copyKey: "channel.post" }),
    ], []] });
    expect((await run()).status).toBe(200);
    const mail = calls.resend.map(({ payload }) => payload);
    expect(mail).toHaveLength(copyKeys.length + 2);
    for (const channel of mail.slice(0, copyKeys.length)) {
      expect(channel.html).toContain(body);
      expect(channel.html).toContain('href="https://unionground.example.org/m?notifications=1"');
      expect(channel.text).toContain(body);
      expect(channel.text).toContain("https://unionground.example.org/m?notifications=1");
    }
    const [reminder, peer] = mail.slice(copyKeys.length);
    expect(reminder.html).toContain(reminderBody);
    expect(reminder.html).toContain('href="https://unionground.example.org/m?notifications=1"');
    expect(reminder.text).toContain(reminderBody);
    expect(reminder.text).toContain("https://unionground.example.org/m?notifications=1");
    expect(reminder.text).not.toContain("/m/messages?filter=reminder");
    expect(peer.html).toContain('href="https://unionground.example.org/m?notifications=1"');
  });

  it.each([
    ["en", "A reminder you set is due", "REMINDER", { title: "Something needs your attention", body: "Open Union Ground to see what's new." }],
    ["es", "Tienes un recordatorio pendiente", "RECORDATORIO", { title: "Algo requiere tu atención", body: "Abre Union Ground para ver las novedades." }],
  ])("opens Reminders from task and event reminder emails and browser pushes in %s", async (lang, subject, eyebrow, banner) => {
    configureFcm();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", VAPID_PUBLIC);
    vi.stubEnv("VAPID_PRIVATE_KEY", "private-vapid-key");
    vi.stubEnv("VAPID_CONTACT", "mailto:push@example.invalid");
    const deliveries = ["workflow.reminder.task", "workflow.reminder.event"].map((copyKey) => ({
      deliveryId: copyKey, kind: "general", copyKey, lang,
    }));
    const calls = installFetch({
      emailClaims: [deliveries.map(claimedEmailRow), []],
      pushClaims: [[
        ...deliveries.map((row) => claimedPushRow({ ...row, nativeInstallations: [claimedNativeInstallation()] })),
        claimedPushRow({ deliveryId: "leadership", kind: "general", copyKey: "governance.leadership_claim.submitted", lang }),
      ], []],
    });
    expect((await run()).status).toBe(200);
    expect(calls.resend).toHaveLength(2);
    for (const { payload: mail } of calls.resend) {
      expect(mail.subject).toBe(subject);
      expect(mail.html).toContain(eyebrow);
      expect(mail.html).toContain('href="https://unionground.example.org/m/messages?filter=reminder"');
      expect(JSON.stringify(mail)).not.toContain(SECRET_TITLE);
      expect(JSON.stringify(mail)).not.toContain(SECRET_BODY);
    }
    expect(pushMock.sendNotification.mock.calls.map(([, payload]) => JSON.parse(payload))).toEqual([
      { ...banner, url: "/m/messages?filter=reminder" },
      { ...banner, url: "/m/messages?filter=reminder" },
      { ...banner, url: "/m?notifications=1" },
    ]);
    expect(calls.fcm.map(({ payload }) => payload.message)).toEqual([
      expect.objectContaining({ notification: banner, data: { screen: "notifications" } }),
      expect.objectContaining({ notification: banner, data: { screen: "notifications" } }),
    ]);
    expect(rpcNames(calls)).not.toContain("get_event_notification_email");
  });

  it("selects fixed, kind-matched email variants without letting them change push or peer privacy", () => {
    expect(templateFor("votes", "en", { copyKey: "vote.results" }).subject).toBe("Ballot results are available");
    expect(templateFor("messages", "es", { copyKey: "channel.mention" }).subject).toBe("Alguien te mencionó en un canal de la campaña");
    expect(templateFor("messages", "en", { copyKey: "vote.results" })).toEqual(TEMPLATES.messages.en);
    expect(templateFor("messages", "en", { copyKey: "channel.mention", source: "peer" }).subject).toBe("Something needs your attention");
    expect(pushTemplateFor("messages", "en", { copyKey: "channel.mention" })).toEqual(pushTemplateFor("messages", "en"));
    expect(pushTemplateFor("votes", "en", { copyKey: "vote.results" }).subject).toBe("Something needs your attention");
    expect(templateFor("general", "en", { copyKey: "workflow.reminder.personal" })).toBeNull();
    expect(pushTemplateFor("general", "en", { copyKey: "mfa.enrolled" })).toBeNull();
    for (const copyKey of ["bid.results.posted", "bid.results.corrected"]) {
      expect(pushTemplateFor("general", "es", { copyKey }).subject).toBe("Algo requiere tu atención");
      expect(templateFor("general", "en", { copyKey })).toBeNull();
    }
  });

  it.each(["en", "es"])("keeps signed-in setbacks out of %s pushes", (lang) => {
    for (const copyKey of [
      "requests.access.declined", "requests.suggestion.declined", "governance.leadership_claim.rejected",
      "governance.leadership_claim.lapsed", "poll.low_participation",
    ]) {
      expect(pushTemplateFor("general", lang, { copyKey })).toBeNull();
    }
    expect(pushTemplateFor("forms", lang, { copyKey: "cosign.withdrew" })).toEqual(lang === "es"
      ? { subject: "Algo requiere tu atención", body: "Abre Union Ground para ver las novedades." }
      : { subject: "Something needs your attention", body: "Open Union Ground to see what's new." });
  });

  it.each(["member_support.steward_changed", "member_qa.official_reply", "digital_action.published"])("allows only generic push copy and no email for %s", (copyKey) => {
    for (const lang of ["en", "es"]) {
      expect(pushTemplateFor("general", lang, { copyKey })).toEqual(pushTemplateFor("cases", lang));
      expect(templateFor("general", lang, { copyKey })).toBeNull();
      expect(pushTemplateFor("general", lang, { copyKey, source: "peer" })).toBeNull();
    }
    expect(pushTemplateFor("general", "en", { copyKey: copyKey + ".unknown" })).toBeNull();
  });

  it("fails closed on a Dues delivery instead of mailing it", async () => {
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ kind: "dues" })], []] });
    const out = await run();

    expect(out.status).toBe(200);
    expect(calls.resend).toHaveLength(0);
    expect(recordBody(calls)[0]).toMatchObject({ status: "skipped" });
  });

  it("never lets member text reach the provider", async () => {
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ lang: "es" })], []] });
    await run();
    const wire = JSON.stringify(calls.resend[0].payload);
    expect(wire).not.toContain(SECRET_TITLE);
    expect(wire).not.toContain(SECRET_BODY);
    expect(wire).toContain(TEMPLATES.cases.es.subject);
  });

  // The key must be stable across the retry that matters — the ambiguous one,
  // where the provider accepted the message but the response was lost and the
  // row comes back on a LATER attempt. Keying on the attempt would defeat that
  // entirely, which is what the previous implementation did.
  it("keys idempotency on the delivery alone, so a later attempt is deduplicated", async () => {
    const first = installFetch({ emailClaims: [[claimedEmailRow()], []] });
    await run();
    const key = first.resend[0].init.headers["Idempotency-Key"];
    expect(key).toMatch(/^sg-notify-[0-9a-f]{48}$/);

    const second = installFetch({ emailClaims: [[claimedEmailRow({ attempt: 4 })], []] });
    await run();
    expect(second.resend[0].init.headers["Idempotency-Key"]).toBe(key);
  });

  it("gives different deliveries different keys, so unrelated mail is never deduplicated", async () => {
    const calls = installFetch({
      emailClaims: [[claimedEmailRow(), claimedEmailRow({ deliveryId: "d2" })], []],
    });
    await run();
    const keys = calls.resend.map((c) => c.init.headers["Idempotency-Key"]);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
  });

  it("is unaffected by which other deliveries share the invocation", async () => {
    const alone = installFetch({ emailClaims: [[claimedEmailRow()], []] });
    await run();
    const withCompany = installFetch({
      emailClaims: [[claimedEmailRow({ deliveryId: "d0" }), claimedEmailRow()], []],
    });
    await run();
    const d1Key = withCompany.resend.find((c) => c.payload.to[0] === "member@example.com"
      && c.init.headers["Idempotency-Key"] === alone.resend[0].init.headers["Idempotency-Key"]);
    expect(d1Key).toBeTruthy();
  });

  // Per-message sends make partial success representable: one rejected message
  // must not drag an accepted sibling back into the queue to be sent twice.
  it("records each message independently when the provider accepts some and rejects others", async () => {
    const calls = installFetch({
      emailClaims: [[claimedEmailRow(), claimedEmailRow({ deliveryId: "d2", email: "two@example.com" })], []],
      resend: (index) => (index === 0
        ? { ok: true, status: 200, text: async () => JSON.stringify({ id: "re-1" }) }
        : { ok: false, status: 422, text: async () => "" }),
    });
    await run();
    const results = recordBody(calls);
    expect(results).toHaveLength(2);
    expect(results.find((r) => r.deliveryId === "d1")).toMatchObject({ status: "sent", providerMessageId: "re-1" });
    expect(results.find((r) => r.deliveryId === "d2")).toMatchObject({ status: "failed" });
  });

  // A 2xx whose body carries no usable id still means the provider accepted the
  // message. Re-sending it because the id was missing would mail the member twice.
  it.each([
    [{}, "no id field"],
    [{ id: null }, "a null id"],
    ["not json at all", "an unparseable body"],
  ])("treats a 2xx with %j (%s) as sent rather than resending", async (payload) => {
    const calls = installFetch({
      emailClaims: [[claimedEmailRow()], []],
      resend: {
        ok: true,
        status: 200,
        text: async () => (typeof payload === "string" ? payload : JSON.stringify(payload)),
      },
    });
    await run();
    expect(recordBody(calls)[0]).toMatchObject({ status: "sent", providerMessageId: null });
  });

  it("returns 502 when every send in the tick fails, rather than a false green", async () => {
    installFetch({
      emailClaims: [[claimedEmailRow(), claimedEmailRow({ deliveryId: "d2" })], []],
      resend: { ok: false, status: 401, text: async () => "" },
    });
    const out = await run();
    expect(out.status).toBe(502);
  });

  it("clears a failed full batch when a later email batch reaches the provider", async () => {
    let firstLimit = 0;
    const firstBatch = (limit) => {
      firstLimit = limit;
      return Array.from({ length: limit }, (_, index) =>
        claimedEmailRow({ deliveryId: `d${index + 1}`, email: `member${index + 1}@example.com` }));
    };
    installFetch({
      emailClaims: [firstBatch, [claimedEmailRow({ deliveryId: "tail", email: "tail@example.com" })], []],
      resend: (index) => (index < firstLimit
        ? { ok: false, status: 503, text: async () => "" }
        : { ok: true, status: 200, text: async () => JSON.stringify({ id: "re-3" }) }),
    });
    const out = await runPaced();
    expect(firstLimit).toBeGreaterThan(DISPATCH_BUDGETS.emailConcurrency);
    expect(out.body.email.providerAttemptedRows).toBe(firstLimit + 1);
    expect(out.body.email.providerFailedRows).toBe(firstLimit);
    expect(out.body.email.providerDown).toBe(false);
    expect(out.status).toBe(200);
  });

  it("does not count budget-deferred email rows as provider attempts", async () => {
    let clock = 0;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    let firstLimit = 0;
    const firstBatch = (limit) => {
      firstLimit = limit;
      return Array.from({ length: limit }, (_, index) =>
        claimedEmailRow({ deliveryId: `failed-${index + 1}`, email: `failed${index + 1}@example.com` }));
    };
    // The second claim answers only after the window for starting a worst-case
    // email has closed, so every row it returns goes back untouched.
    const deferredBatch = () => {
      clock = DISPATCH_BUDGETS.invocationMs - DISPATCH_BUDGETS.emailRowWorstCaseMs - DISPATCH_BUDGETS.recordReserveMs + 1;
      return Array.from({ length: DISPATCH_BUDGETS.emailConcurrency }, (_, index) =>
        claimedEmailRow({ deliveryId: `deferred-${index + 1}`, email: `deferred${index + 1}@example.com` }));
    };
    installFetch({
      emailClaims: [firstBatch, deferredBatch],
      resend: { ok: false, status: 503, text: async () => "" },
    });
    const out = await runPaced();
    expect(out.body.email.providerAttemptedRows).toBe(firstLimit);
    expect(out.body.email.providerFailedRows).toBe(firstLimit);
    expect(out.body.email.deferred).toBe(DISPATCH_BUDGETS.emailConcurrency);
    expect(out.body.email.providerDown).toBe(true);
    expect(out.status).toBe(502);
  });

  it("rejects a claimed row with no usable lease before contacting the provider", async () => {
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ attempt: null })], []] });
    const out = await run();
    expect(calls.resend).toHaveLength(0);
    expect(out.status).toBe(500);
  });

  it("marks a row with no address as skipped, not retried forever", async () => {
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ email: null })], []] });
    await run();
    expect(calls.resend).toHaveLength(0);
    expect(recordBody(calls)[0]).toMatchObject({ status: "skipped", error: "no email address" });
  });

  // 'general' is the kind a member cannot switch off, so a sendable fallback
  // for it would be a hole straight through the preference system.
  it.each(["general", "somethingnew"])("fails closed on the unsendable kind %s", async (kind) => {
    const calls = installFetch({ emailClaims: [[claimedEmailRow({ kind })], []] });
    await run();
    expect(calls.resend).toHaveLength(0);
    expect(recordBody(calls)[0]).toMatchObject({ status: "skipped", error: "kind is not outbound-eligible" });
  });

  it("records a transport failure as failed", async () => {
    const calls = installFetch({
      emailClaims: [[claimedEmailRow()], []],
      resend: { ok: false, status: 429, text: async () => "" },
    });
    await run();
    expect(recordBody(calls)[0]).toMatchObject({ status: "failed", error: "resend http 429" });
  });

  // A send that is not recorded becomes a duplicate on the next watchdog cycle,
  // so swallowing the record failure is exactly the wrong move.
  it("surfaces a record-RPC failure as a 500 rather than reporting success", async () => {
    installFetch({ emailClaims: [[claimedEmailRow()], []], recordFails: true });
    const out = await run();
    expect(out.status).toBe(500);
    expect(out.body.error).toContain("record_notification_delivery_results");
  });

  it("keeps claiming while a full batch comes back, then stops", async () => {
    // Returning exactly the requested limit proves another claim is
    // attempted; the empty second claim stops the loop.
    const full = (limit) => Array.from({ length: limit }, (_, index) =>
      claimedEmailRow({ deliveryId: `d${index + 1}` }));
    const calls = installFetch({
      emailClaims: [full, []],
    });
    await runPaced();
    const claims = calls.rpc.filter((c) => c.name === "claim_notification_deliveries" && c.body.p_channel === "email");
    expect(claims).toHaveLength(2);
  });

  // Claiming more than the remaining budget can process is what strands rows in
  // 'sending' and re-sends them a watchdog cycle later.
  //
  // Pinned to the exact figure rather than an upper bound: the claim size is now
  // derived from the budget alone (there is no separate constant cap, because
  // the budget bound was always the smaller of the two and a cap of 60 could
  // never be reached). An exact assertion is what makes a change to
  // EMAIL_SEND_TIMEOUT_MS, EMAIL_CONCURRENCY, or the budget shares visible here
  // instead of silently altering throughput.
  it("claims exactly what a full email budget can finish", async () => {
    const calls = installFetch({ emailClaims: [[], []] });
    await run();
    const claim = calls.rpc.find((c) => c.name === "claim_notification_deliveries" && c.body.p_channel === "email");
    expect(claim.body.p_limit).toBe(EMAIL_FULL_BUDGET_LIMIT);
  });

  it("paces mail at half the Resend team rate", () => {
    expect(DISPATCH_BUDGETS.emailRequestsPerSecond).toBe(DISPATCH_BUDGETS.resendTeamRequestsPerSecond / 2);
    expect(Number.isInteger(DISPATCH_BUDGETS.emailRequestsPerSecond)).toBe(true);
  });

  it("starts mail after slow housekeeping calls, because email has the whole invocation budget", async () => {
    // The old sequential email share left about one second in which a send
    // could start; two slow housekeeping calls used it all and sent nothing.
    let clock = 0;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const calls = installFetch({
      emailClaims: [[claimedEmailRow()], []],
      onRpc: (name) => {
        if (name === "expire_notification_deliveries" || name === "queue_contract_expiry_reminders") clock += 10_000;
      },
    });
    const out = await run();
    expect(calls.resend).toHaveLength(1);
    expect(out.body.email.sent).toBe(1);
    expect(out.status).toBe(200);
  });

  it("paces Resend sends and hands back those whose slot comes too late to finish", async () => {
    let clock = 0;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    // The claim answers when exactly one worst-case email still fits, so a
    // send may wait at most that less the send and the question before it.
    const remainingAtStart = DISPATCH_BUDGETS.emailRowWorstCaseMs + DISPATCH_BUDGETS.recordReserveMs;
    const slackMs = DISPATCH_BUDGETS.emailRowWorstCaseMs - DISPATCH_BUDGETS.emailSendTimeoutMs - DISPATCH_BUDGETS.sendCheckTimeoutMs;
    const slots = Math.floor((slackMs * DISPATCH_BUDGETS.emailRequestsPerSecond) / 1_000) + 1;
    const claimed = slots + 4;
    const calls = installFetch({
      emailClaims: [() => {
        clock = DISPATCH_BUDGETS.invocationMs - remainingAtStart;
        return Array.from({ length: claimed }, (_, index) =>
          claimedEmailRow({ deliveryId: `d${index + 1}`, email: `member${index + 1}@example.com` }));
      }],
    });
    const out = await runPaced();
    expect(calls.resend).toHaveLength(slots);
    expect(out.body.email.sent).toBe(slots);
    expect(out.body.email.deferred).toBe(claimed - slots);
    expect(out.body.email.providerAttemptedRows).toBe(slots);
    expect(recordBody(calls).filter((r) => r.status === "deferred"))
      .toEqual(Array.from({ length: claimed - slots }, () => expect.objectContaining({ error: "deferred: email channel budget" })));
    expect(out.body.email.deadlineReached).toBeUndefined();
    expect(out.status).toBe(200);
  });

  it("runs email and push side by side, so neither channel waits for the other", async () => {
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", VAPID_PUBLIC);
    vi.stubEnv("VAPID_PRIVATE_KEY", "private-value");
    vi.stubEnv("VAPID_CONTACT", "mailto:alerts@example.org");
    // The email send cannot finish until the push send has started. Run one
    // channel after the other and neither would ever complete.
    let pushStarted;
    const pushStartedPromise = new Promise((resolve) => { pushStarted = resolve; });
    pushMock.sendNotification.mockImplementation(async () => {
      pushStarted();
      return { statusCode: 201 };
    });
    const calls = installFetch({
      emailClaims: [[claimedEmailRow()], []],
      pushClaims: [[claimedPushRow()], []],
      resend: async () => {
        await pushStartedPromise;
        return { ok: true, status: 200, text: async () => JSON.stringify({ id: "re-1" }) };
      },
    });
    const out = await run();
    expect(calls.resend).toHaveLength(1);
    expect(out.body.email.sent).toBe(1);
    expect(out.body.push.sent).toBe(1);
    expect(out.status).toBe(200);
  });

  it("treats the end of the email window as healthy throttling after successful sends", async () => {
    let clock = 0;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const calls = installFetch({
      emailClaims: [() => {
        // Exactly one worst-case email still fits: these two send, and no
        // further claim is made.
        clock = DISPATCH_BUDGETS.invocationMs - DISPATCH_BUDGETS.emailRowWorstCaseMs - DISPATCH_BUDGETS.recordReserveMs;
        return [claimedEmailRow(), claimedEmailRow({ deliveryId: "d2" })];
      }],
    });
    const out = await run();
    expect(calls.resend).toHaveLength(2);
    expect(calls.rpc.filter((c) => c.name === "claim_notification_deliveries" && c.body.p_channel === "email")).toHaveLength(1);
    expect(out.body.email.sent).toBe(2);
    expect(out.body.email.deadlineReached).toBeUndefined();
    expect(out.status).toBe(200);
  });

  it("returns a claimed email row to pending when it could no longer finish and be recorded", async () => {
    let clock = 0;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const calls = installFetch({
      emailClaims: [() => {
        clock = DISPATCH_BUDGETS.invocationMs - DISPATCH_BUDGETS.emailRowWorstCaseMs - DISPATCH_BUDGETS.recordReserveMs + 1;
        return [claimedEmailRow()];
      }],
    });
    const out = await run();
    expect(calls.resend).toHaveLength(0);
    expect(recordBody(calls)[0]).toMatchObject({
      status: "deferred",
      error: "deferred: email channel budget",
    });
    expect(out.body.email.deferred).toBe(1);
    expect(out.body.email.deadlineReached).toBeUndefined();
  });

  it("claims nothing when the claim call itself could use up the time to start a row", async () => {
    let clock = 0;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const boundary = DISPATCH_BUDGETS.claimTimeoutMs + DISPATCH_BUDGETS.recordReserveMs + DISPATCH_BUDGETS.emailRowWorstCaseMs;
    const claimsAt = async (remainingMs) => {
      clock = 0;
      const calls = installFetch({
        emailClaims: [[], []],
        onRpc: (name) => {
          if (name === "queue_contract_expiry_reminders") clock = DISPATCH_BUDGETS.invocationMs - remainingMs;
        },
      });
      await run();
      return calls.rpc.filter((c) => c.name === "claim_notification_deliveries" && c.body.p_channel === "email");
    };
    expect(await claimsAt(boundary - 1)).toHaveLength(0);
    const [claim] = await claimsAt(boundary);
    expect(claim.body.p_limit).toBeGreaterThan(0);
  });
});

// #16228: whoever switches a kind off between the claim and the send no longer gets that one.
describe("the last question before an email or a browser push", () => {
  const say = (value) => ({ ok: true, status: 200, text: async () => JSON.stringify(value) });
  const refuse = (status, code) => ({ ok: false, status, text: async () => JSON.stringify({ code }) });
  const asked = (calls) => calls.rpc.filter(({ name }) => name === "check_notification_send").map(({ body }) => body);
  const email = { claims: { emailClaims: [[claimedEmailRow({ sendCheck: true }), claimedEmailRow({ deliveryId: "d2", leaseEpoch: 7, sendCheck: true })]] }, sent: (calls) => calls.resend.length };
  const push = { claims: { pushClaims: [[claimedPushRow({ deliveryId: "d1", sendCheck: true }), claimedPushRow({ deliveryId: "d2", leaseEpoch: 7, sendCheck: true, subscriptions: [claimedWebSubscription({ endpoint: "https://fcm.googleapis.com/x/2" })] })]] },
    sent: () => pushMock.sendNotification.mock.calls.length };
  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "re-key"); vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <notify@example.com>");
    vi.stubEnv("NOTIFY_APP_URL", "https://unionground.example.org/m");
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", "public"); vi.stubEnv("VAPID_PRIVATE_KEY", "private");
    vi.stubEnv("VAPID_CONTACT", "mailto:alerts@example.org");
  });

  for (const [channel, { claims, sent }] of Object.entries({ email, push })) {
    it(`asks for each ${channel} with its own live lease, before it goes`, async () => {
      const calls = installFetch({ ...claims, sendCheck: () => { expect(sent(calls)).toBeLessThan(2); return say("send"); } });
      await runPaced();
      expect(asked(calls)).toHaveLength(2);
      expect(asked(calls)).toEqual(expect.arrayContaining([{ p_delivery_id: "d1", p_attempt: 1, p_lease_epoch: 1 }, { p_delivery_id: "d2", p_attempt: 1, p_lease_epoch: 7 }]));
      expect(sent(calls)).toBe(2);
    });

    it.each([["stop", "skipped"], ["wait", "deferred"]])(`sends no ${channel} after "%s", marks it %s, and still sends the other`, async (answer, status) => {
      const calls = installFetch({ ...claims, sendCheck: ({ p_delivery_id: id }) => say(id === "d1" ? answer : "send") });
      const out = await runPaced();
      expect(sent(calls)).toBe(1);
      expect(Object.fromEntries(recordBody(calls).map((row) => [row.deliveryId, row.status]))).toEqual({ d1: status, d2: "sent" });
      // The person's own choice is no fault of the run.
      expect(out.status).toBe(200);
    });

    it.each([["an error", () => refuse(500, "XX000")], ["a refused call", () => refuse(403, "42501")], ["a route that is not there", () => refuse(404, null)],
      ["a function the schema cache misses", () => refuse(404, "PGRST202")], ["an undefined function, perhaps inside this one", () => refuse(404, "42883")],
      ["another answer", () => say(true)], ["no answer", () => { throw new Error("timeout"); }]])(`sends no ${channel} on %s, keeps it for later and says so`, async (_label, sendCheck) => {
      const calls = installFetch({ ...claims, sendCheck });
      const out = await runPaced();
      expect(sent(calls)).toBe(0);
      expect(recordBody(calls).map((row) => row.status)).toEqual(["deferred", "deferred"]);
      expect(out.status).not.toBe(200);
      expect(JSON.stringify(out.body)).toContain("send-check");
    });

    it(`sends the ${channel} as before, and asks nothing, when the claim comes from the database without the question`, async () => {
      const plain = Object.fromEntries(Object.entries(claims).map(([name, [rows]]) => [name, [rows.map(({ sendCheck: _mark, ...row }) => row)]]));
      const calls = installFetch({ ...plain, sendCheck: () => refuse(404, "PGRST202") });
      const out = await runPaced();
      expect(asked(calls)).toEqual([]);
      expect(sent(calls)).toBe(2);
      expect(out.status).toBe(200);
    });
  }

  // One lookup fails, before or after a good answer: that message stays, the other one goes.
  describe.each(Object.entries({
    email: { first: (id) => claimedEmailRow({ deliveryId: id, sendCheck: true }), queue: "emailClaims", sent: email.sent },
    push: { first: (id) => claimedPushRow({ deliveryId: id, sendCheck: true, subscriptions: [claimedWebSubscription({ endpoint: `https://fcm.googleapis.com/x/${id}` })] }), queue: "pushClaims", sent: push.sent },
  }))("one failed lookup by %s", (_channel, { first: made, queue, sent }) => {
    const failures = { "schema cache": () => refuse(404, "PGRST202"), "undefined function": () => refuse(404, "42883"), "server error": () => refuse(500, "XX000"), "no answer": () => { throw new Error("timeout"); } };
    const cases = Object.keys(failures).flatMap((failure) => [["before", failure], ["after", failure]]);

    it.each(cases)("%s a good answer in the same batch (%s)", async (order, failure) => {
      const failing = order === "before" ? "m1" : "m2";
      const calls = installFetch({ [queue]: [[made("m1"), made("m2"), made("m3")]], sendCheck: ({ p_delivery_id: id }) => (id === failing ? failures[failure]() : say("send")) });
      const out = await runPaced();
      expect(asked(calls).map((body) => body.p_delivery_id).sort()).toEqual(["m1", "m2", "m3"]);
      expect(sent(calls)).toBe(2);
      expect(Object.fromEntries(recordBody(calls).map((row) => [row.deliveryId, row.status]))).toEqual({ m1: "sent", m2: "sent", m3: "sent", [failing]: "deferred" });
      expect(out.status).toBe(502);
    });

    it("does not hold back the next batch, which is asked about too", async () => {
      let batch = 0;
      const full = (limit) => { batch += 1; const name = `b${batch}`; return Array.from({ length: batch === 1 ? limit : 2 }, (_, index) => made(`${name}-${index}`)); };
      const calls = installFetch({ [queue]: [full, full], sendCheck: ({ p_delivery_id: id }) => (id === "b1-0" ? refuse(404, "PGRST202") : say(id === "b2-1" ? "stop" : "send")) });
      await runPaced();
      const ids = asked(calls).map((body) => body.p_delivery_id);
      expect(ids).toEqual(expect.arrayContaining(["b1-0", "b2-0", "b2-1"]));
      const written = Object.fromEntries(calls.rpc.filter(({ name }) => name === "record_notification_delivery_results").flatMap(({ body }) => body.p_results).map((row) => [row.deliveryId, row.status]));
      expect(written).toMatchObject({ "b1-0": "deferred", "b1-1": "sent", "b2-0": "sent", "b2-1": "skipped" });
      expect(sent(calls)).toBe(ids.length - 2);
    });
  });

  it.each(["PGRST202", "42883"])("asks for every later row and the other channel after one lookup failed (%s)", async (code) => {
    const ids = ["e1", "e2", "e3"];
    let answered = 0;
    const calls = installFetch({ emailClaims: [ids.map((deliveryId) => claimedEmailRow({ deliveryId, sendCheck: true }))], pushClaims: [[claimedPushRow({ sendCheck: true })]],
      sendCheck: ({ p_delivery_id: id }) => { if (id === "p1") return refuse(404, code); answered += 1; return answered === 2 ? refuse(404, code) : say(answered === 1 ? "send" : "stop"); } });
    const out = await runPaced();
    expect(asked(calls).map((body) => body.p_delivery_id).sort()).toEqual([...ids, "p1"]);
    expect(calls.resend).toHaveLength(1);
    expect(pushMock.sendNotification).not.toHaveBeenCalled();
    const written = calls.rpc.filter(({ name }) => name === "record_notification_delivery_results").flatMap(({ body }) => body.p_results);
    expect(Object.fromEntries(written.map((row) => [row.deliveryId, row.status]))).toEqual({ e1: "sent", e2: "deferred", e3: "skipped", p1: "deferred" });
    expect(out.status).toBe(502);
  });

  // The time of each question and of each email, with answers that take as long as given.
  async function timed(count, takes, answer = () => "send") {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const asks = [], sends = [];
    try {
      installFetch({ emailClaims: [Array.from({ length: count }, (_, index) => claimedEmailRow({ deliveryId: `t${index}`, sendCheck: true }))],
        resend: () => { sends.push(Date.now()); return { ok: true, status: 200, text: async () => JSON.stringify({ id: "re" }) }; },
        sendCheck: async () => { const at = asks.length; asks.push(Date.now()); await new Promise((done) => { setTimeout(done, takes(at)); }); return say(answer(sends)); } });
      const pending = run();
      await vi.runAllTimersAsync();
      await pending;
    } finally { vi.useRealTimers(); }
    return { asks, sends };
  }

  it("asks when the email's turn has come: a switch turned off during the wait still counts", async () => {
    // Eight emails are under way together. The switch goes off when the third has started.
    const { asks, sends } = await timed(8, () => 0, (started) => (started.length >= 3 ? "stop" : "send"));
    expect(asks).toHaveLength(8);
    expect(sends).toHaveLength(3);
  });

  it("starts each email at its answer, and never two closer than the rate allows, however long the answers take", async () => {
    const takes = [900, 0, 0, 40, 600, 0, 10, 0, 300, 0, 0, 0];
    const { asks, sends } = await timed(takes.length, (at) => takes[at]);
    expect(sends).toHaveLength(takes.length);
    expect(sends.map((time, index) => time - asks[index])).toEqual(takes);
    for (let index = 1; index < sends.length; index += 1) expect(sends[index] - sends[index - 1]).toBeGreaterThanOrEqual(1_000 / DISPATCH_BUDGETS.emailRequestsPerSecond);
  });

  // #17088: a run with `windowMs` left to start emails in, more mail waiting than it can send,
  // and answers that take `askMs`. What it picked up, sent and handed back.
  async function endOfRun(windowMs, askMs, { marked = true, claimMs = 0 } = {}) {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const startedAt = Date.now();
    const after = (ms, value) => new Promise((done) => { setTimeout(() => done(value), ms); });
    let made = 0;
    const claim = (limit) => {
      vi.setSystemTime(Date.now() + claimMs);
      return Array.from({ length: limit }, () => claimedEmailRow({ deliveryId: `w${made += 1}`, ...(marked ? { sendCheck: true } : {}) }));
    };
    try {
      const left = windowMs + DISPATCH_BUDGETS.claimTimeoutMs + DISPATCH_BUDGETS.recordReserveMs + DISPATCH_BUDGETS.emailRowWorstCaseMs;
      installFetch({
        emailClaims: Array.from({ length: 50 }, () => claim),
        onRpc: (name) => { if (name === "queue_contract_expiry_reminders") vi.setSystemTime(startedAt + DISPATCH_BUDGETS.invocationMs - left); },
        resend: () => after(150, { ok: true, status: 200, text: async () => JSON.stringify({ id: "re" }) }),
        sendCheck: () => after(askMs, say("send")),
      });
      const pending = run();
      await vi.runAllTimersAsync();
      const { claimed, sent, deferred } = (await pending).body.email;
      return { claimed, sent, deferred };
    } finally { vi.useRealTimers(); }
  }

  it.each([0, 3, 10, 30, 60, 145].flatMap((seconds) => [[seconds, 2_900, 0], [seconds, 2_900, 9_900], [seconds, 900, 0], [seconds, 900, 9_900]]))(
    "picks up no email it cannot ask about and send: %i s left, answers in %i ms, a claim in %i ms", async (seconds, askMs, claimMs) => {
      const { claimed, sent, deferred } = await endOfRun(seconds * 1_000, askMs, { claimMs });
      expect(claimed).toBeGreaterThan(0);
      expect({ sent, deferred }).toEqual({ sent: claimed, deferred: 0 });
    });

  // One slot is 200 ms. The run stays busy to the end of its window, as before the question was counted.
  it.each([3, 10, 30, 60, 145].flatMap((seconds) => [[seconds, 20, true], [seconds, 0, false]]))(
    "keeps the full rate to the end when answers are quick or nothing is asked: %i s left, %i ms, asked %s", async (seconds, askMs, marked) => {
      const { claimed, sent, deferred } = await endOfRun(seconds * 1_000, askMs, { marked });
      expect(sent).toBeGreaterThanOrEqual((seconds * 1_000) / (1_000 / DISPATCH_BUDGETS.emailRequestsPerSecond + askMs));
      expect({ sent, deferred }).toEqual({ sent: claimed, deferred: 0 });
    });

  it("keeps a browser the push has reached when another one has to wait", async () => {
    const targets = [claimedWebSubscription(), claimedWebSubscription({ endpoint: "https://fcm.googleapis.com/x/2" })];
    let turn = 0;
    const calls = installFetch({ pushClaims: [[claimedPushRow({ subscriptions: targets, sendCheck: true })]], sendCheck: () => say(turn++ ? "wait" : "send") });
    await runPaced();
    expect(recordBody(calls)).toEqual([expect.objectContaining({ status: "deferred", deliveredTargetKeys: [targets[0].targetKey] })]);
  });

  it("leaves phones to their own question", async () => {
    configureFcm();
    const calls = installFetch({ pushClaims: [[claimedPushRow({ subscriptions: [], nativeInstallations: [claimedNativeInstallation()], sendCheck: true })]] });
    await runPaced();
    expect(asked(calls)).toEqual([]);
    expect(calls.fcm).toHaveLength(1);
  });
});

describe("push channel", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", VAPID_PUBLIC);
    vi.stubEnv("VAPID_PRIVATE_KEY", "private-value");
    vi.stubEnv("VAPID_CONTACT", "mailto:alerts@example.org");
  });

  // No default VAPID contact: the sibling product's address must never reach a
  // push service, so web push without VAPID_CONTACT is incomplete and degraded
  // before anything is claimed.
  it("treats web push without VAPID_CONTACT as incomplete and claims nothing", async () => {
    vi.stubEnv("VAPID_CONTACT", undefined);
    const calls = installFetch({ pushClaims: [[claimedPushRow()], []] });
    const out = await run();
    expect(pushMock.setVapidDetails).not.toHaveBeenCalled();
    expect(pushMock.sendNotification).not.toHaveBeenCalled();
    expect(out.body.push.degradedProviders).toContain("web");
    expect(calls.rpc.some((call) => call.name === "claim_notification_deliveries" && call.body.p_channel === "push")).toBe(false);
    expect(out.status).not.toBe(200);
  });

  it("returns a non-2xx health result when claimed push work is deferred at the deadline", async () => {
    vi.spyOn(Date, "now")
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(200_000)
      .mockReturnValue(200_000);
    const calls = installFetch({ pushClaims: [[claimedPushRow()], []] });
    const out = await run();
    expect(recordBody(calls)[0]).toMatchObject({ status: "deferred" });
    expect(out.status).toBe(502);
    expect(out.body.push.deadlineReached).toBe(true);
    expect(out.body.error).toContain("dispatch deadline reached: push");
  });

  it("treats a saturated successful push batch as healthy throttling", async () => {
    let clockReads = 0;
    vi.spyOn(Date, "now").mockImplementation(() => {
      clockReads += 1;
      return clockReads <= 4 ? 0 : DISPATCH_BUDGETS.invocationMs;
    });
    const calls = installFetch({
      pushClaims: [[
        claimedPushRow(),
        claimedPushRow({
          deliveryId: "p2",
          subscriptions: [claimedWebSubscription({ endpoint: "https://fcm.googleapis.com/x/2" })],
        }),
      ]],
    });
    const out = await run();
    expect(pushMock.sendNotification).toHaveBeenCalledTimes(2);
    expect(recordBody(calls)).toHaveLength(2);
    expect(out.body.push.sent).toBe(2);
    expect(out.body.push.deadlineReached).toBeUndefined();
    expect(out.status).toBe(200);
  });

  it("signs provider assertions with the configured keys and bounded claims", () => {
    const now = 1_786_969_800;
    const apns = createApnsJwt({
      teamId: "ABCDEFGHIJ",
      keyId: "KLMNOPQRST",
      privateKey: apnsKeyPair.privateKey,
    }, now);
    const [apnsHeader, apnsClaims, apnsSignature] = apns.split(".");
    expect(JSON.parse(Buffer.from(apnsHeader, "base64url"))).toEqual({ alg: "ES256", kid: "KLMNOPQRST" });
    expect(JSON.parse(Buffer.from(apnsClaims, "base64url"))).toEqual({ iss: "ABCDEFGHIJ", iat: now });
    expect(cryptoVerify("sha256", Buffer.from(`${apnsHeader}.${apnsClaims}`), {
      key: apnsKeyPair.publicKey,
      dsaEncoding: "ieee-p1363",
    }, Buffer.from(apnsSignature, "base64url"))).toBe(true);

    const fcm = createFcmAssertion({
      clientEmail: "push@example-fixture-fcm.iam.gserviceaccount.com",
      privateKey: fcmKeyPair.privateKey,
    }, now);
    const [fcmHeader, fcmClaims, fcmSignature] = fcm.split(".");
    expect(JSON.parse(Buffer.from(fcmHeader, "base64url"))).toEqual({ alg: "RS256", typ: "JWT" });
    expect(JSON.parse(Buffer.from(fcmClaims, "base64url"))).toMatchObject({
      iss: "push@example-fixture-fcm.iam.gserviceaccount.com",
      iat: now,
      exp: now + 3600,
    });
    expect(cryptoVerify("RSA-SHA256", Buffer.from(`${fcmHeader}.${fcmClaims}`), fcmKeyPair.publicKey,
      Buffer.from(fcmSignature, "base64url"))).toBe(true);
  });

  it("caches the APNs provider token and gives offline phones a one-hour delivery window", () => {
    const now = 1_786_969_800;
    const configuration = {
      teamId: "ABCDEFGHIJ",
      keyId: "KLMNOPQRST",
      privateKey: apnsKeyPair.privateKey,
      bundleId: "org.unionground.app",
      authenticationToken: null,
      authenticationTokenIssuedAt: 0,
    };
    const installation = claimedNativeInstallation({ provider: "apns", environment: "sandbox", token: "b".repeat(80) });
    const first = createApnsHeaders(configuration, installation, now);
    const reused = createApnsHeaders(configuration, installation, now + 20 * 60);
    const refreshed = createApnsHeaders(configuration, installation, now + 50 * 60);

    expect(first[":path"]).toBe(`/3/device/${installation.token}`);
    expect(first["apns-expiration"]).toBe(String(now + 3600));
    expect(reused.authorization).toBe(first.authorization);
    expect(refreshed.authorization).not.toBe(first.authorization);
  });

  it("sends an APNs destination and cancels only a timed-out sibling on the shared session", async () => {
    vi.useFakeTimers();
    const requests = [];
    const client = Object.assign(new EventEmitter(), {
      closed: false,
      destroyed: false,
      destroy: vi.fn(),
      request: vi.fn(() => {
        const request = Object.assign(new EventEmitter(), {
          setEncoding: vi.fn(),
          write: vi.fn(),
          end: vi.fn(),
          close: vi.fn(function close(code) {
            this.closed = true;
            this.emit("close");
            expect(code).toBe(http2Constants.NGHTTP2_CANCEL);
          }),
        });
        requests.push(request);
        return request;
      }),
    });
    const configuration = {
      teamId: "ABCDEFGHIJ",
      keyId: "KLMNOPQRST",
      privateKey: apnsKeyPair.privateKey,
      bundleId: "org.unionground.app",
      authenticationToken: null,
      authenticationTokenIssuedAt: 0,
      sessions: new Map([["https://api.sandbox.push.apple.com", client]]),
    };
    const template = { subject: "Union Base", body: "Open the app." };
    const stalled = sendOneApns(configuration, claimedNativeInstallation({
      provider: "apns", environment: "sandbox", token: "b".repeat(80),
    }), template);
    const healthy = sendOneApns(configuration, claimedNativeInstallation({
      provider: "apns", environment: "sandbox", token: "c".repeat(80),
    }), template, "messages");

    expect(JSON.parse(requests[1].end.mock.calls[0][0])).toMatchObject({
      screen: "messages",
      aps: { alert: { title: template.subject, body: template.body } },
    });
    requests[1].emit("response", { [http2Constants.HTTP2_HEADER_STATUS]: 200 });
    requests[1].emit("end");
    await expect(healthy).resolves.toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(stalled).resolves.toEqual({ ok: false, terminal: false, statusCode: 0 });
    expect(requests[0].close).toHaveBeenCalledTimes(1);
    expect(client.destroy).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("preserves APNs terminal classification when the stream closes after 410 headers", async () => {
    const requests = [];
    const client = Object.assign(new EventEmitter(), {
      closed: false,
      destroyed: false,
      destroy: vi.fn(),
      request: vi.fn(() => {
        const request = Object.assign(new EventEmitter(), {
          setEncoding: vi.fn(),
          write: vi.fn(),
          end: vi.fn(),
          close: vi.fn(),
        });
        requests.push(request);
        return request;
      }),
    });
    const configuration = {
      teamId: "ABCDEFGHIJ",
      keyId: "KLMNOPQRST",
      privateKey: apnsKeyPair.privateKey,
      bundleId: "org.unionground.app",
      authenticationToken: null,
      authenticationTokenIssuedAt: 0,
      sessions: new Map([["https://api.sandbox.push.apple.com", client]]),
    };
    const pending = sendOneApns(configuration, claimedNativeInstallation({
      provider: "apns", environment: "sandbox", token: "b".repeat(80),
    }), { subject: "Union Base", body: "Open the app." });

    requests[0].emit("response", { [http2Constants.HTTP2_HEADER_STATUS]: 410 });
    requests[0].emit("close");
    await expect(pending).resolves.toEqual({ ok: false, terminal: true, statusCode: 410 });
    expect(client.destroy).not.toHaveBeenCalled();
  });

  it("requires an explicit compatible routing environment on every native claim", () => {
    expect(nativeInstallationAllowed(claimedNativeInstallation())).toBe(true);
    expect(nativeInstallationAllowed(claimedNativeInstallation({ provider: "apns", environment: "sandbox", token: "b".repeat(64) }))).toBe(true);
    expect(nativeInstallationAllowed(claimedNativeInstallation({ provider: "apns", environment: "sandbox", token: "b".repeat(80) }))).toBe(true);
    expect(nativeInstallationAllowed(claimedNativeInstallation({ provider: "apns", environment: "sandbox", token: "b".repeat(79) }))).toBe(false);
    expect(nativeInstallationAllowed(claimedNativeInstallation({ provider: "apns", environment: "development", token: "b".repeat(64) }))).toBe(false);
    expect(nativeInstallationAllowed(claimedNativeInstallation({ environment: "sandbox" }))).toBe(false);
  });

  it.each([
    ['FCM', {}],
    ['APNs', { provider: 'apns', environment: 'sandbox', token: 'b'.repeat(80) }],
  ])('defers a legacy %s claim without spending an attempt or contacting providers', async (_, fields) => {
    configureFcm();
    const legacy = claimedNativeInstallation(fields);
    delete legacy.sessionHandle;
    const calls = installFetch({ pushClaims: [[claimedPushRow({ subscriptions: [], nativeInstallations: [legacy] })], []] });
    await run();
    expect(recordBody(calls)[0]).toMatchObject({ status: 'deferred' });
    expect(calls.fcm).toHaveLength(0);
    expect(calls.oauth).toHaveLength(0);
    expect(calls.rpc.some(call => call.name === 'authorize_native_push_dispatch')).toBe(false);
  });

  it('defers the whole mixed delivery when a legacy native claim is present', async () => {
    configureFcm();
    const legacy = claimedNativeInstallation();
    delete legacy.sessionHandle;
    const calls = installFetch({ pushClaims: [[claimedPushRow({ nativeInstallations: [legacy, claimedNativeInstallation()] })], []] });
    await run();
    expect(recordBody(calls)[0]).toMatchObject({ status: 'deferred', error: 'native claim schema unavailable' });
    expect(pushMock.sendNotification).not.toHaveBeenCalled();
    expect(calls.fcm).toHaveLength(0);
    expect(calls.oauth).toHaveLength(0);
    expect(calls.rpc.some(call => call.name === 'authorize_native_push_dispatch')).toBe(false);
  });

  it.each([false, null, {}, 'true'])("never contacts FCM on a refused or malformed reauthorization %j", async (nativeAuthorize) => {
    configureFcm();
    const calls = installFetch({ nativeAuthorize, pushClaims: [[claimedPushRow({ subscriptions: [], nativeInstallations: [claimedNativeInstallation()] })], []] });
    await run();
    expect(calls.fcm).toHaveLength(0);
    expect(calls.oauth).toHaveLength(0);
    expect(calls.rpc.some((call) => call.name === 'authorize_native_push_dispatch')).toBe(true);
    expect(recordBody(calls)[0].status).not.toBe('sent');
  });

  it("defers a native target when reauthorization is unavailable without contacting its provider", async () => {
    configureFcm();
    const calls = installFetch({ nativeAuthorize: async () => ({ ok: false, status: 503, text: async () => '' }), pushClaims: [[claimedPushRow({ subscriptions: [], nativeInstallations: [claimedNativeInstallation()] })], []] });
    await run();
    expect(calls.fcm).toHaveLength(0);
    expect(recordBody(calls)[0]).toMatchObject({ status: 'deferred' });
  });

  it('binds reauthorization to the claimed lease and opaque target identity without sending credentials', async () => {
    configureFcm();
    const target = claimedNativeInstallation();
    const row = claimedPushRow({ subscriptions: [], nativeInstallations: [target] });
    const calls = installFetch({ pushClaims: [[row], []] });
    await run();
    expect(calls.rpc.find((call) => call.name === 'authorize_native_push_dispatch').body).toEqual({
      p_delivery_id: row.deliveryId, p_attempt: row.attempt, p_lease_epoch: row.leaseEpoch,
      p_installation_id: target.installationId, p_provider: target.provider,
      p_environment: target.environment, p_token_hash: target.tokenHash, p_session_handle: target.sessionHandle,
    });
    expect(JSON.stringify(calls.rpc)).not.toContain(NATIVE_TOKEN);
    expect(calls.fcm).toHaveLength(1);
  });

  it("sends a generic FCM payload after bounded stale cleanup", async () => {
    configureFcm();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", undefined);
    const calls = installFetch({
      pushClaims: [[claimedPushRow({ kind: "cases", subscriptions: [], nativeInstallations: [claimedNativeInstallation()] })], []],
      stalePruned: 2,
    });
    const out = await run();
    expect(out.status).toBe(200);
    expect(calls.rpc.find((call) => call.name === "prune_stale_native_push_installations")?.body)
      .toMatchObject({ p_limit: 100 });
    expect(calls.oauth).toHaveLength(1);
    expect(calls.fcm).toHaveLength(1);
    const wire = calls.fcm[0].payload.message;
    expect(wire.token).toBe(NATIVE_TOKEN);
    expect(wire.notification).toEqual({
      title: "Something needs your attention",
      body: "Open Union Ground to see what's new.",
    });
    expect(wire.data).toEqual({ screen: "notifications" });
    expect(JSON.stringify(wire)).not.toContain(SECRET_TITLE);
    expect(JSON.stringify(wire)).not.toContain(SECRET_BODY);
    expect(recordBody(calls)[0]).toMatchObject({ status: "sent" });
  });

  // #16228: a deadline alert switched off after the claim waits; it is not dropped as a dead phone.
  it.each([
    ["general", "member_qa.official_reply"], ["general", "digital_action.published"],
    ["deadlines", undefined], ["general", "contract.expiry.60"], ["general", "bid.results.posted"],
  ])("defers %s %s when native authorization changes after claim", async (kind, copyKey) => {
    configureFcm();
    const row = claimedPushRow({ kind, copyKey, subscriptions: [], nativeInstallations: [claimedNativeInstallation()] });
    const calls = installFetch({ nativeAuthorize: false, pushClaims: [[row], []] });
    expect((await run()).status).toBe(200);
    expect(calls.fcm).toHaveLength(0);
    expect(recordBody(calls)[0]).toMatchObject({ status: "deferred" });
  });

  it("still drops another push whose phone is refused, and keeps the phones a waiting deadline alert has reached", async () => {
    configureFcm();
    const lost = claimedPushRow({ kind: "cases", subscriptions: [], nativeInstallations: [claimedNativeInstallation()] });
    const dropped = installFetch({ nativeAuthorize: false, pushClaims: [[lost], []] });
    await run();
    expect(recordBody(dropped)[0]).toMatchObject({ status: "skipped" });
    const both = claimedPushRow({ kind: "deadlines", nativeInstallations: [claimedNativeInstallation()] });
    const calls = installFetch({ nativeAuthorize: false, pushClaims: [[both], []] });
    await run();
    expect(recordBody(calls)[0]).toMatchObject({ status: "deferred", deliveredTargetKeys: both.subscriptions.map((entry) => entry.targetKey) });
  });

  it.each(["member_qa.official_reply", "digital_action.published"])("opens only Notifications for %s without sending an identifier", async (copyKey) => {
    configureFcm();
    const row = claimedPushRow({ kind: "general", copyKey, lang: "es", nativeInstallations: [claimedNativeInstallation()] });
    const calls = installFetch({ pushClaims: [[row], []] });
    await run();
    const message = calls.fcm[0].payload.message;
    expect(message.notification).toEqual({ title: "Algo requiere tu atención", body: "Abre Union Ground para ver las novedades." });
    expect(message.data).toEqual({ screen: "notifications" });
    const payload = JSON.parse(pushMock.sendNotification.mock.calls[0][1]);
    expect(payload).toEqual({ ...message.notification, url: "/m?notifications=1" });
  });

  it.each(["bid.results.posted", "bid.results.corrected"])("sends %s with generic text and an opaque delivery reference", async (copyKey) => {
    configureFcm();
    const deliveryId = "12345678-1234-4234-8234-123456789abc";
    const row = claimedPushRow({ deliveryId, kind: "general", copyKey, lang: "es", subscriptions: [], nativeInstallations: [claimedNativeInstallation()] });
    const calls = installFetch({ pushClaims: [[row], []] });
    await run();

    expect(calls.fcm).toHaveLength(1);
    const message = calls.fcm[0].payload.message;
    expect(message.notification.title).toBe("Algo requiere tu atención");
    expect(message.data).toEqual({ screen: "notifications", delivery_id: deliveryId });
    expect(JSON.stringify(message)).not.toContain(SECRET_BODY);
  });

  it("prunes a terminal FCM token only with its exact non-secret identity", async () => {
    configureFcm();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", undefined);
    const calls = installFetch({
      pushClaims: [[claimedPushRow({ subscriptions: [], nativeInstallations: [claimedNativeInstallation()] })], []],
      fcm: {
        ok: false,
        status: 404,
        json: async () => ({ error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }),
      },
    });
    await run();
    const prune = calls.rpc.find((call) => call.name === "prune_native_push_installation");
    expect(prune.body).toEqual({
      p_installation_id: NATIVE_INSTALLATION_ID,
      p_provider: "fcm",
      p_environment: "production",
      p_token_hash: NATIVE_HASH,
    });
    expect(JSON.stringify(prune.body)).not.toContain(NATIVE_TOKEN);
    expect(recordBody(calls)[0]).toMatchObject({ status: "skipped", error: "all push endpoints expired" });
  });

  it("retries a terminal FCM token when its installation cannot be pruned", async () => {
    configureFcm();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", undefined);
    const calls = installFetch({
      pushClaims: [[claimedPushRow({ subscriptions: [], nativeInstallations: [claimedNativeInstallation()] })], []],
      nativePrune: false,
      fcm: {
        ok: false,
        status: 404,
        json: async () => ({ error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }),
      },
    });
    const out = await run();
    expect(out.body.push.pruned).toBe(0);
    expect(out.body.push.providerDown).toBe(false);
    expect(out.body.push.cleanupFailed).toBe(true);
    expect(out.status).toBe(502);
    expect(out.body.error).toContain("stale-token cleanup");
    expect(recordBody(calls)[0]).toMatchObject({ status: "failed", error: "push failed: 503" });
  });

  it("does not prune a bare FCM 404 that is not provider-reported UNREGISTERED", async () => {
    configureFcm();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", undefined);
    const calls = installFetch({
      pushClaims: [[claimedPushRow({ subscriptions: [], nativeInstallations: [claimedNativeInstallation()] })], []],
      fcm: {
        ok: false,
        status: 404,
        json: async () => ({ error: { status: "NOT_FOUND", message: "project mismatch" } }),
      },
    });
    const out = await run();
    expect(calls.rpc.some((call) => call.name === "prune_native_push_installation")).toBe(false);
    expect(recordBody(calls)[0]).toMatchObject({ status: "failed", error: "push failed: 404" });
    expect(out.status).toBe(502);
  });

  it("shares one first-use FCM OAuth exchange across concurrent installation sends", async () => {
    configureFcm();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", undefined);
    const second = claimedNativeInstallation({
      installationId: "4b4e0fab-98a1-4d60-a07f-a7283c85d533",
      token: `second-${"y".repeat(64)}`,
      tokenHash: "c".repeat(64),
    });
    const calls = installFetch({
      pushClaims: [[claimedPushRow({
        subscriptions: [],
        nativeInstallations: [claimedNativeInstallation(), second],
      })], []],
    });
    await run();
    expect(calls.oauth).toHaveLength(1);
    expect(calls.fcm).toHaveLength(2);
    expect(recordBody(calls)[0].deliveredTargetKeys).toEqual([
      `native:${NATIVE_INSTALLATION_ID}`,
      `native:${second.installationId}`,
    ]);
  });

  it("fails a malformed native claim without contacting or logging a provider token", async () => {
    configureFcm();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", undefined);
    const calls = installFetch({
      pushClaims: [[claimedPushRow({
        subscriptions: [],
        nativeInstallations: [claimedNativeInstallation({ environment: "sandbox" })],
      })], []],
    });
    const out = await run();
    expect(calls.fcm).toHaveLength(0);
    expect(recordBody(calls)[0]).toMatchObject({ status: "failed", error: "push failed: 422" });
    expect(out.body.push.providerDown).toBe(false);
    expect(out.body.push.invalidTargets).toBe(1);
    expect(out.status).toBe(502);
    expect(out.body.error).toContain("malformed target data");
    expect(JSON.stringify(console.error.mock.calls)).not.toContain(NATIVE_TOKEN);
  });

  it("rejects partial FCM credentials before claiming a delivery", async () => {
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", undefined);
    vi.stubEnv("FCM_SERVICE_ACCOUNT_JSON", "{}");
    const calls = installFetch({ pushClaims: [[claimedPushRow()], []] });
    const out = await run();
    expect(calls.rpc.filter((call) => call.name === "claim_notification_deliveries")).toHaveLength(0);
    expect(out.status).toBe(500);
    expect(out.body.push.error).toBe("push provider configuration rejected");
  });

  it("keeps web push running but reports a separately configured native provider as degraded", async () => {
    vi.stubEnv("FCM_SERVICE_ACCOUNT_JSON", "{}");
    const calls = installFetch({ pushClaims: [[claimedPushRow()], []] });
    const out = await run();
    expect(pushMock.sendNotification).toHaveBeenCalledTimes(1);
    expect(recordBody(calls)[0]).toMatchObject({ status: "sent" });
    expect(out.status).toBe(502);
    expect(out.body.push.degradedProviders).toEqual(["fcm"]);
    expect(out.body.error).toContain("push degraded");
  });

  it.each(["APNS_TEAM_ID", "APNS_KEY_ID", "APNS_PRIVATE_KEY", "APNS_BUNDLE_ID"])("rejects an isolated %s before claiming native delivery", async (key) => {
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", undefined);
    vi.stubEnv(key, "incomplete-test-setting");
    const calls = installFetch({ pushClaims: [[claimedPushRow()], []] });
    const out = await run();
    expect(calls.rpc.filter((call) => call.name === "claim_notification_deliveries")).toHaveLength(0);
    expect(out.status).toBe(500);
    expect(out.body.push).toMatchObject({ configured: true, error: "push provider configuration rejected", degradedProviders: ["apns"] });
    expect(JSON.stringify(out.body)).not.toContain("incomplete-test-setting");
  });

  it("preserves web delivery while reporting partial APNs configuration", async () => {
    vi.stubEnv("APNS_BUNDLE_ID", "org.unionground.app");
    const calls = installFetch({ pushClaims: [[claimedPushRow()], []] });
    const out = await run();
    expect(pushMock.sendNotification).toHaveBeenCalledTimes(1);
    expect(recordBody(calls)[0]).toMatchObject({ status: "sent" });
    expect(out.status).toBe(502);
    expect(out.body.push.degradedProviders).toEqual(["apns"]);
  });

  it("keeps delivery running but reports failed stale native-token housekeeping", async () => {
    configureFcm();
    const calls = installFetch({ pushClaims: [[claimedPushRow()], []], stalePruneFails: true });
    const out = await run();
    expect(pushMock.sendNotification).toHaveBeenCalledTimes(1);
    expect(recordBody(calls)[0]).toMatchObject({ status: "sent" });
    expect(out.status).toBe(502);
    expect(out.body.push.staleCleanupFailed).toBe(true);
    expect(out.body.error).toContain("stale-token cleanup");
  });

  it.each(["en", "es"])("opens the notice list from a generic event push in %s", async (lang) => {
    configureFcm();
    const nativeInstallations = [claimedNativeInstallation()];
    const calls = installFetch({ pushClaims: [[claimedPushRow({ lang, nativeInstallations })], []] });
    const out = await run();
    expect(out.status).toBe(200);
    expect(pushMock.sendNotification).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(pushMock.sendNotification.mock.calls[0][1]);
    const { subject: title, body } = TEMPLATES.events[lang];
    expect(payload).toEqual({ title, body, url: "/m?notifications=1" });
    expect(calls.fcm[0].payload.message.notification).toEqual({ title, body });
    expect(calls.fcm[0].payload.message.data).toEqual({ screen: "notifications" });
    expect(JSON.stringify(payload)).not.toContain(SECRET_TITLE);
    expect(recordBody(calls)[0]).toMatchObject({ deliveryId: "p1", attempt: 1, status: "sent" });
  });

  // Shoulder rule: a push banner reads on a lock screen, so case/form/vote
  // pushes must not name their topic. Email keeps the per-topic subject — an
  // inbox sits behind the mail account's own lock.
  it("collapses sensitive push kinds to the generic title", async () => {
    installFetch({ pushClaims: [[claimedPushRow({ kind: "cases" })], []] });
    await run();
    const payload = JSON.parse(pushMock.sendNotification.mock.calls[0][1]);
    expect(payload.title).toBe("Something needs your attention");
    expect(payload.title).not.toBe(TEMPLATES.cases.en.subject);
    expect(payload.url).toBe("/m?notifications=1");
    expect(JSON.stringify(payload)).not.toMatch(/case|form|vote/i);
  });

  it("collapses in the member's language", async () => {
    installFetch({ pushClaims: [[claimedPushRow({ kind: "votes", lang: "es" })], []] });
    await run();
    const payload = JSON.parse(pushMock.sendNotification.mock.calls[0][1]);
    expect(payload.title).toBe("Algo requiere tu atención");
  });

  it("keeps the collapse scoped to exactly the privacy-sensitive topics", () => {
    // 'appointments' joined 2026-08-01: that a one-on-one is booked at all is
    // the sensitive fact. No 'dues': Union Ground has no dues notices.
    expect([...PUSH_SENSITIVE_KINDS].sort()).toEqual(["appointments", "cases", "forms", "votes", "workload"]);
    for (const kind of PUSH_SENSITIVE_KINDS) {
      const metadata = kind === "workload" ? { event: "reminder", receiptCode: null } : null;
      expect(pushTemplateFor(kind, "en", metadata).subject).toBe("Something needs your attention");
    }
    // Non-sensitive kinds keep their per-topic (already shoulder-safe) copy…
    for (const kind of ["deadlines", "tasks", "events"]) {
      expect(pushTemplateFor(kind, "en")).toEqual(TEMPLATES[kind].en);
    }
    // …and the fail-closed gate survives the wrapper.
    expect(pushTemplateFor("general", "en")).toBeNull();
    // Email must never inherit the collapse.
    expect(templateFor("cases", "en").subject).toBe(TEMPLATES.cases.en.subject);
  });

  // The defect this pins: setVapidDetails throws on a malformed key, and doing
  // that AFTER the claim burns an attempt on every claimed row for a problem
  // that has nothing to do with them.
  it("validates the VAPID configuration before claiming anything", async () => {
    pushMock.setVapidDetails.mockImplementation(() => {
      throw new Error("Vapid public key should be 65 bytes long when decoded");
    });
    const calls = installFetch({ pushClaims: [[claimedPushRow()], []] });
    const out = await run();
    const claims = calls.rpc.filter((c) => c.name === "claim_notification_deliveries" && c.body.p_channel === "push");
    expect(claims).toHaveLength(0);
    expect(out.status).toBe(500);
    expect(out.body.push.error).toContain("push provider configuration rejected");
  });

  it("prunes a 410 endpoint and skips the delivery when every endpoint is dead", async () => {
    pushMock.sendNotification.mockRejectedValue(Object.assign(new Error("gone"), { statusCode: 410 }));
    const calls = installFetch({ pushClaims: [[claimedPushRow()], []] });
    await run();
    expect(calls.deletes).toHaveLength(1);
    expect(calls.deletes[0].target).toContain(encodeURIComponent("https://fcm.googleapis.com/x/1"));
    // Without an exact count the DELETE cannot be told apart from a no-op.
    expect(calls.deletes[0].init.headers.Prefer).toContain("count=exact");
    expect(recordBody(calls)[0]).toMatchObject({ status: "skipped", error: "all push endpoints expired" });
  });

  it("retries a terminal web endpoint when its subscription cannot be pruned", async () => {
    pushMock.sendNotification.mockRejectedValue(Object.assign(new Error("gone"), { statusCode: 410 }));
    const calls = installFetch({
      pushClaims: [[claimedPushRow()], []],
      pruneStatus: { ok: false, status: 503 },
    });
    const out = await run();
    expect(out.body.push.pruned).toBe(0);
    expect(out.body.push.providerDown).toBe(false);
    expect(out.body.push.cleanupFailed).toBe(true);
    expect(out.status).toBe(502);
    expect(out.body.error).toContain("stale-token cleanup");
    expect(recordBody(calls)[0]).toMatchObject({ status: "failed", error: "push failed: 503" });
  });

  it("prefers a real provider failure over a simultaneous cleanup failure", async () => {
    configureFcm();
    pushMock.sendNotification.mockRejectedValue(Object.assign(new Error("gone"), { statusCode: 410 }));
    const calls = installFetch({
      pushClaims: [[claimedPushRow({ nativeInstallations: [claimedNativeInstallation()] })], []],
      pruneStatus: { ok: false, status: 503 },
      fcm: { ok: false, status: 500, json: async () => ({ error: { status: "INTERNAL" } }) },
    });
    const out = await run();
    expect(out.body.push.cleanupFailed).toBe(true);
    // The web provider answered authoritatively with a terminal 410, so the
    // provider set is not wholly down even though the sibling FCM send failed.
    expect(out.body.push.providerDown).toBe(false);
    expect(out.status).toBe(502);
    expect(recordBody(calls)[0]).toMatchObject({ status: "failed", error: "push failed: 500" });
  });

  it("prefers a real provider failure over simultaneous malformed target data", async () => {
    configureFcm();
    const calls = installFetch({
      pushClaims: [[claimedPushRow({
        subscriptions: [claimedWebSubscription({ endpoint: "https://internal.example.com/push" })],
        nativeInstallations: [claimedNativeInstallation()],
      })], []],
      fcm: { ok: false, status: 500, json: async () => ({ error: { status: "INTERNAL" } }) },
    });
    const out = await run();
    expect(out.body.push.invalidTargets).toBe(1);
    expect(out.body.push.providerDown).toBe(true);
    expect(out.status).toBe(502);
    expect(recordBody(calls)[0]).toMatchObject({ status: "failed", error: "push failed: 500" });
  });

  it("ignores non-send rows when every actual provider send fails", async () => {
    configureFcm();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", undefined);
    const malformed = claimedPushRow({
      deliveryId: "malformed",
      subscriptions: [],
      nativeInstallations: [claimedNativeInstallation({ environment: "sandbox" })],
    });
    const providerFailure = claimedPushRow({
      deliveryId: "provider-failure",
      subscriptions: [],
      nativeInstallations: [claimedNativeInstallation()],
    });
    const calls = installFetch({
      pushClaims: [[malformed, providerFailure], []],
      fcm: { ok: false, status: 500, json: async () => ({ error: { status: "INTERNAL" } }) },
    });
    const out = await run();
    expect(calls.fcm).toHaveLength(1);
    expect(out.body.push.invalidTargets).toBe(1);
    expect(out.body.push.providerDown).toBe(true);
    expect(out.status).toBe(502);
  });

  it("clears a failed full batch when a later push batch reaches a provider", async () => {
    let firstLimit = 0;
    const firstBatch = (limit) => {
      firstLimit = limit;
      return Array.from({ length: limit }, (_, index) => claimedPushRow({
        deliveryId: `p${index + 1}`,
        subscriptions: [claimedWebSubscription({ endpoint: `https://fcm.googleapis.com/x/${index + 1}` })],
      }));
    };
    pushMock.sendNotification.mockImplementation(async ({ endpoint }) => {
      if (endpoint.endsWith("/tail")) return { statusCode: 201 };
      throw Object.assign(new Error("down"), { statusCode: 503 });
    });
    installFetch({
      pushClaims: [firstBatch, [claimedPushRow({
        deliveryId: "tail",
        subscriptions: [claimedWebSubscription({ endpoint: "https://fcm.googleapis.com/x/tail" })],
      })], []],
    });
    const out = await run();
    // Rows of one claim run DISPATCH_BUDGETS.pushRowConcurrency at a time.
    expect(firstLimit).toBe(DISPATCH_BUDGETS.pushRowConcurrency);
    expect(out.body.push.providerAttemptedRows).toBe(firstLimit + 1);
    expect(out.body.push.providerFailedRows).toBe(firstLimit);
    expect(out.body.push.providerDown).toBe(false);
    expect(out.status).toBe(200);
  });

  it("runs the rows of one push claim side by side, never more than the row concurrency", async () => {
    let open = 0;
    let peak = 0;
    pushMock.sendNotification.mockImplementation(async () => {
      open += 1;
      peak = Math.max(peak, open);
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      open -= 1;
      return { statusCode: 201 };
    });
    installFetch({
      pushClaims: [(limit) => Array.from({ length: limit }, (_, index) => claimedPushRow({
        deliveryId: `p${index + 1}`,
        subscriptions: [claimedWebSubscription({ endpoint: `https://fcm.googleapis.com/x/${index + 1}` })],
      })), []],
    });
    const out = await run();
    expect(peak).toBe(DISPATCH_BUDGETS.pushRowConcurrency);
    expect(out.body.push.sent).toBe(DISPATCH_BUDGETS.pushRowConcurrency);
    expect(out.status).toBe(200);
  });

  it("treats a retryable provider error as failed, not dead", async () => {
    pushMock.sendNotification.mockRejectedValue(Object.assign(new Error("boom"), { statusCode: 500 }));
    const calls = installFetch({ pushClaims: [[claimedPushRow()], []] });
    await run();
    expect(calls.deletes).toHaveLength(0);
    expect(recordBody(calls)[0]).toMatchObject({ status: "failed", error: "push failed: 500" });
  });

  it("treats a plain error with no statusCode as retryable rather than dead", async () => {
    pushMock.sendNotification.mockRejectedValue(new Error("socket hang up"));
    const calls = installFetch({ pushClaims: [[claimedPushRow()], []] });
    await run();
    expect(calls.deletes).toHaveLength(0);
    expect(recordBody(calls)[0].status).toBe("failed");
  });

  it("defers an unavailable sibling without burning the row or losing an accepted target receipt", async () => {
    const calls = installFetch({
      pushClaims: [[claimedPushRow({ nativeInstallations: [claimedNativeInstallation()] })], []],
    });
    const out = await run();
    expect(pushMock.sendNotification).toHaveBeenCalledTimes(1);
    expect(recordBody(calls)[0]).toMatchObject({
      status: "deferred",
      error: "provider unavailable: fcm",
      deliveredTargetKeys: [claimedWebSubscription().targetKey],
    });
    expect(out.body.push.configurationDeferred).toBe(1);
    expect(out.body.push.unavailableProviders).toEqual(["fcm"]);
    expect(out.status).toBe(502);
  });

  it("does not refund a real provider failure when another provider is unavailable", async () => {
    pushMock.sendNotification.mockRejectedValue(Object.assign(new Error("boom"), { statusCode: 500 }));
    const calls = installFetch({
      pushClaims: [[claimedPushRow({ nativeInstallations: [claimedNativeInstallation()] })], []],
    });
    const out = await run();
    expect(recordBody(calls)[0]).toMatchObject({ status: "failed", error: "push failed: 500" });
    expect(recordBody(calls)[0]).not.toHaveProperty("deliveredTargetKeys");
    expect(out.body.push.configurationDeferred).toBe(0);
    expect(out.body.push.unavailableProviders).toEqual(["fcm"]);
    expect(out.status).toBe(502);
  });

  it("retries only the failed sibling after recording the accepted target receipt", async () => {
    configureFcm();
    const native = claimedNativeInstallation();
    const firstClaim = claimedPushRow({ nativeInstallations: [native] });
    const retryClaim = claimedPushRow({ attempt: 2, subscriptions: [], nativeInstallations: [native] });
    const calls = installFetch({
      pushClaims: [[firstClaim], [retryClaim]],
      fcm: (index) => index === 0
        ? { ok: false, status: 500, json: async () => ({ error: { status: "INTERNAL" } }) }
        : { ok: true, status: 200, json: async () => ({ name: "message-2" }) },
    });

    const partial = await run();
    expect(partial.status).toBe(200);
    expect(partial.body.push.providerDown).toBe(false);
    expect((await run()).status).toBe(200);
    expect(pushMock.sendNotification).toHaveBeenCalledTimes(1);
    expect(calls.fcm).toHaveLength(2);
    const results = calls.rpc
      .filter((call) => call.name === "record_notification_delivery_results")
      .flatMap((call) => call.body.p_results);
    expect(results[0]).toMatchObject({
      status: "failed",
      deliveredTargetKeys: [claimedWebSubscription().targetKey],
    });
    expect(results[1]).toMatchObject({
      attempt: 2,
      status: "sent",
      deliveredTargetKeys: [native.targetKey],
    });
  });

  it("sends to a live endpoint and prunes a dead one in the same delivery", async () => {
    pushMock.sendNotification
      .mockRejectedValueOnce(Object.assign(new Error("gone"), { statusCode: 410 }))
      .mockResolvedValueOnce({ statusCode: 201 });
    const calls = installFetch({
      pushClaims: [[claimedPushRow({
        subscriptions: [
          claimedWebSubscription({ endpoint: "https://fcm.googleapis.com/dead" }),
          claimedWebSubscription({ endpoint: "https://fcm.googleapis.com/live" }),
        ],
      })], []],
    });
    const out = await run();
    expect(out.body.push.pruned).toBe(1);
    expect(recordBody(calls)[0].status).toBe("sent");
  });

  it("skips a delivery with no subscriptions", async () => {
    const calls = installFetch({ pushClaims: [[claimedPushRow({ subscriptions: [] })], []] });
    await run();
    expect(pushMock.sendNotification).not.toHaveBeenCalled();
    expect(recordBody(calls)[0]).toMatchObject({ status: "skipped", error: "no usable push subscriptions" });
  });

  // The database constrains stored endpoints, but the dispatcher is what makes
  // the request. A row restored from a pre-constraint backup must not turn this
  // service-role function into an SSRF primitive. Every other push fixture uses
  // FCM, so without this the allow-list could be deleted and stay green.
  it.each([
    "https://127.0.0.1/push/1",
    "http://fcm.googleapis.com/x/1",
    "https://internal.example.com/x/1",
    "https://evil.com/googleapis.com",
    "https://notgoogleapis.com/x/1",
  ])("refuses to POST a claimed endpoint outside the allow-list: %s", async (endpoint) => {
    const calls = installFetch({
      pushClaims: [[claimedPushRow({ subscriptions: [claimedWebSubscription({ endpoint })] })], []],
    });
    await run();
    expect(pushMock.sendNotification).not.toHaveBeenCalled();
    expect(recordBody(calls)[0]).toMatchObject({ status: "failed", error: "push failed: 422" });
  });

  it("still sends to the real push hosts", async () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/x",
      "https://updates.push.services.mozilla.com/wpush/v2/x",
      "https://sin.notify.windows.com/w/?token=x",
      "https://api.push.apple.com/3/device/x",
    ]) {
      vi.clearAllMocks();
      pushMock.sendNotification.mockResolvedValue({ statusCode: 201 });
      installFetch({ pushClaims: [[claimedPushRow({ subscriptions: [claimedWebSubscription({ endpoint })] })], []] });
      await run();
      expect(pushMock.sendNotification).toHaveBeenCalledTimes(1);
    }
  });

  // Counting a prune that did not happen reports a self-healing queue that is
  // in fact re-sending to the same dead endpoint on every tick.
  it("does not count a prune whose DELETE failed", async () => {
    const calls = installFetch({
      pushClaims: [[claimedPushRow()], []],
      pruneStatus: { ok: false, status: 500 },
    });
    pushMock.sendNotification.mockRejectedValue(Object.assign(new Error("gone"), { statusCode: 410 }));
    const out = await run();
    expect(calls.deletes).toHaveLength(1);
    expect(out.body.push.pruned).toBe(0);
  });

  // The defect this pins: PostgREST returns 204 for a DELETE that matched no
  // rows, so a prune that removed nothing used to be counted as a success. The
  // summary then showed a self-healing queue while the dead endpoint stayed in
  // the table and was re-sent on every tick, forever.
  it("does not count a prune whose DELETE matched no rows", async () => {
    const calls = installFetch({ pushClaims: [[claimedPushRow()], []], pruneCount: 0 });
    pushMock.sendNotification.mockRejectedValue(Object.assign(new Error("gone"), { statusCode: 410 }));
    const out = await run();
    expect(calls.deletes).toHaveLength(1);
    expect(out.body.push.pruned).toBe(0);
  });

  it("does not count a prune whose response carries no count at all", async () => {
    const calls = installFetch({
      pushClaims: [[claimedPushRow()], []],
      pruneStatus: { ok: true, status: 204, headers: new Headers() },
    });
    pushMock.sendNotification.mockRejectedValue(Object.assign(new Error("gone"), { statusCode: 410 }));
    const out = await run();
    expect(calls.deletes).toHaveLength(1);
    expect(out.body.push.pruned).toBe(0);
  });

  // Push claims are sized off the serial per-row worst case, unlike email: a
  // push row sends up to ten subscriptions and dispatchPushBatch walks rows one
  // at a time, so the concurrency inside a row must not be credited against the
  // batch. Pinned exactly for the same reason as the email limit.
  it("claims exactly what a full push budget can finish", async () => {
    const calls = installFetch({ pushClaims: [[], []] });
    await run();
    const claim = calls.rpc.find((c) => c.name === "claim_notification_deliveries" && c.body.p_channel === "push");
    expect(claim.body.p_limit).toBe(PUSH_FULL_BUDGET_LIMIT);
  });

  it("fails closed on an unsendable kind before reaching the push service", async () => {
    const calls = installFetch({ pushClaims: [[claimedPushRow({ kind: "general" })], []] });
    await run();
    expect(pushMock.sendNotification).not.toHaveBeenCalled();
    expect(recordBody(calls)[0]).toMatchObject({ status: "skipped", error: "kind is not outbound-eligible" });
  });
});

describe("templateFor", () => {
  it("covers every sendable kind in both languages", () => {
    for (const kind of ["deadlines", "cases", "forms", "votes", "events", "tasks", "appointments", "messages"]) {
      for (const lang of ["en", "es"]) {
        const template = templateFor(kind, lang);
        expect(template.subject.length).toBeGreaterThan(0);
        expect(template.body.length).toBeGreaterThan(0);
      }
    }
  });

  it("has no Dues template in either language or on the lock screen", () => {
    expect(templateFor("dues", "en")).toBeNull();
    expect(templateFor("dues", "es")).toBeNull();
    expect(pushTemplateFor("dues", "en")).toBeNull();
  });

  it("names Union Ground, never a retired name, in every template", () => {
    const all = JSON.stringify([TEMPLATES, pushTemplateFor("cases", "en"), pushTemplateFor("cases", "es")]);
    expect(all).not.toMatch(/Solid ?Ground|Union Base|509/);
    expect(all).toContain("Union Ground");
  });

  it("returns nothing sendable for kinds that must stay in-app", () => {
    expect(templateFor("general", "en")).toBeNull();
    expect(templateFor("unknown", "en")).toBeNull();
    expect(templateFor(undefined, "en")).toBeNull();
    // Prototype keys must not resolve to a template.
    expect(templateFor("constructor", "en")).toBeNull();
    expect(templateFor("toString", "en")).toBeNull();
  });

  it("falls back to English for an unknown language rather than failing", () => {
    expect(templateFor("cases", "fr")).toEqual(TEMPLATES.cases.en);
  });

  it("selects bilingual workload receipt and reminder templates from closed metadata", () => {
    expect(templateFor("workload", "en", { event: "receipt", receiptCode: "a3f81c92" })).toEqual({
      subject: "Workplace log received",
      body: "Your workplace log receipt is #a3f81c92. Keep this code for your records.",
    });
    const reminder = { event: "reminder", receiptCode: null };
    expect(templateFor("workload", "en", reminder)).toEqual({
      subject: "Workplace log reminder",
      body: "You scheduled this reminder to update your workplace log. Open the workplace log to add an entry.",
    });
    expect(templateFor("workload", "es", reminder)).toEqual({
      subject: "Recordatorio del registro del lugar de trabajo",
      body: "Programaste este recordatorio para actualizar tu registro del centro de trabajo. Ábrelo para añadir una entrada.",
    });
    expect(pushTemplateFor("workload", "en", reminder)).toEqual({
      subject: "Something needs your attention",
      body: "Open Union Ground to see what's new.",
    });
  });

  it("fails closed on malformed workload metadata", () => {
    for (const metadata of [
      null,
      {},
      { event: "other" },
      { event: "receipt", receiptCode: "A3F81C92" },
      { event: "receipt", receiptCode: "a3f81c9" },
      { event: "reminder", receiptCode: "a3f81c92" },
    ]) {
      expect(templateFor("workload", "en", metadata)).toBeNull();
    }
  });

  it("collapses workload push copy and never exposes a receipt code", () => {
    const push = pushTemplateFor("workload", "en", { event: "receipt", receiptCode: "a3f81c92" });
    expect(push).toEqual({ subject: "Something needs your attention", body: "Open Union Ground to see what's new." });
    expect(JSON.stringify(push)).not.toContain("a3f81c92");
  });
});

// Both of these are exported for exactly this: they are the two pure decisions
// in a function that otherwise only runs against a live queue, and they were
// only ever covered incidentally through the handler. A direct test says what
// each one is FOR, and pins the boundaries the handler tests cannot express.
describe("pushEndpointAllowed", () => {
  // The only outbound-request gate in a service-role function. It answers
  // "may this claimed row make me POST somewhere", so it fails closed on
  // anything it cannot positively recognise.
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://sin.notify.windows.com/w/?token=abc",
    "https://api.push.apple.com/3/device/abc",
    // The bare suffix, not just a subdomain of it.
    "https://push.services.mozilla.com/wpush/v2/abc",
  ])("allows the real push host %s", (endpoint) => {
    expect(pushEndpointAllowed(endpoint)).toBe(true);
  });

  it.each([
    ["http://fcm.googleapis.com/x", "plaintext http"],
    ["ftp://fcm.googleapis.com/x", "a non-http scheme"],
    ["https://127.0.0.1/push/1", "a loopback address"],
    ["https://169.254.169.254/latest/meta-data/", "the cloud metadata address"],
    ["https://internal.example.com/x", "an arbitrary host"],
    // Suffix matching must be anchored on a dot boundary and on the HOST, not
    // anywhere in the URL — these are the three shapes that break a naive
    // `endpoint.includes(suffix)` or `host.endsWith(suffix)` check.
    ["https://notgoogleapis.com/x", "a host that merely ends in the suffix text"],
    ["https://evil.com/googleapis.com", "the suffix hidden in the path"],
    ["https://evil.com/?to=fcm.googleapis.com", "the suffix hidden in the query"],
    ["https://fcm.googleapis.com.evil.com/x", "the suffix as a left-hand label"],
    ["https://evil.com#fcm.googleapis.com", "the suffix hidden in the fragment"],
  ])("rejects %s (%s)", (endpoint) => {
    expect(pushEndpointAllowed(endpoint)).toBe(false);
  });

  it.each([
    ["", "an empty string"],
    ["not a url", "an unparseable value"],
    ["//fcm.googleapis.com/x", "a scheme-relative reference"],
    [null, "null"],
    [undefined, "undefined"],
    [{ endpoint: "https://fcm.googleapis.com/x" }, "an object"],
    [["https://fcm.googleapis.com/x"], "an array"],
  ])("rejects %j (%s) instead of throwing", (endpoint) => {
    expect(pushEndpointAllowed(endpoint)).toBe(false);
  });

  it("is case-insensitive about the host, as DNS is", () => {
    expect(pushEndpointAllowed("https://FCM.GoogleAPIs.COM/fcm/send/abc")).toBe(true);
  });
});

// The lease guard is what stops a malformed claim reaching a provider, and it
// lived as two hand-copied blocks — one per channel — with no test of its own,
// so a divergence between them would have been invisible. Now that both
// channels call the same function, this is what says the guard is FOR.
describe("assertLeases", () => {
  it.each(["email", "push"])("accepts a well-formed %s batch", (scope) => {
    expect(() => assertLeases(scope, [
      { deliveryId: "d1", attempt: 1, leaseEpoch: 1 },
      { deliveryId: "d2", attempt: 7, leaseEpoch: 9 },
    ])).not.toThrow();
    // An empty claim is the ordinary "no work waiting" case, not a fault.
    expect(() => assertLeases(scope, [])).not.toThrow();
  });

  // A missing `attempt` is dropped from the JSON and silently ignored by the
  // recorder; an explicit null aborts the whole record call. Either way the row
  // stays 'sending' and is re-sent later, so the batch has to be refused BEFORE
  // a provider is contacted — on either channel.
  it.each([
    [{ deliveryId: "d1", leaseEpoch: 1 }, "a missing attempt"],
    [{ deliveryId: "d1", attempt: null, leaseEpoch: 1 }, "an explicit null attempt"],
    [{ deliveryId: "d1", attempt: "1", leaseEpoch: 1 }, "an attempt that is a string"],
    [{ deliveryId: "d1", attempt: 1.5, leaseEpoch: 1 }, "a fractional attempt"],
    [{ deliveryId: "d1", attempt: 0, leaseEpoch: 1 }, "attempt 0, which no claim ever writes"],
    [{ attempt: 1, leaseEpoch: 1 }, "no delivery id"],
    [{ deliveryId: "", attempt: 1, leaseEpoch: 1 }, "an empty delivery id"],
    [{ deliveryId: 42, attempt: 1, leaseEpoch: 1 }, "a delivery id that is not a string"],
    [{ deliveryId: "d1", attempt: 1 }, "a missing lease epoch"],
    [{ deliveryId: "d1", attempt: 1, leaseEpoch: null }, "a null lease epoch"],
    [{ deliveryId: "d1", attempt: 1, leaseEpoch: "1" }, "a string lease epoch"],
    [{ deliveryId: "d1", attempt: 1, leaseEpoch: 1.5 }, "a fractional lease epoch"],
    [{ deliveryId: "d1", attempt: 1, leaseEpoch: 0 }, "lease epoch 0"],
  ])("rejects %j (%s) on both channels", (row) => {
    for (const scope of ["email", "push"]) {
      expect(() => assertLeases(scope, [row])).toThrow(/without a usable lease/);
    }
  });

  it("refuses the whole batch when only one row is malformed", () => {
    expect(() => assertLeases("push", [
      { deliveryId: "p1", attempt: 1, leaseEpoch: 1 },
      { deliveryId: "p2", attempt: null, leaseEpoch: 1 },
    ])).toThrow(/without a usable lease/);
  });
});

describe("idempotencyKey", () => {
  it("is stable for a delivery id, which is what makes the ambiguous retry safe", () => {
    expect(idempotencyKey("d1")).toBe(idempotencyKey("d1"));
    // Same delivery arriving as a number must not mint a second key: the id
    // round-trips through JSON, and a duplicate key means a duplicate email.
    expect(idempotencyKey(42)).toBe(idempotencyKey("42"));
  });

  it("is unique per delivery, so unrelated mail is never deduplicated", () => {
    const ids = ["d1", "d2", "d10", "00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
    expect(new Set(ids.map(idempotencyKey)).size).toBe(ids.length);
  });

  it("emits the prefixed 48-hex-character shape Resend is handed", () => {
    expect(idempotencyKey("d1")).toMatch(/^sg-notify-[0-9a-f]{48}$/);
  });
});

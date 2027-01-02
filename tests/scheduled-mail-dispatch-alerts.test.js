// @vitest-environment node
import { waitUntil } from "@vercel/functions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import engagement from "../api/engagement-delivery.js";
import intake from "../api/intake-topic-send-dispatch.js";
import exportsJob from "../api/organization-exports.js";
import constantContact from "../api/constant-contact-sync.js";
import { run, stubClaimEnv } from "./helpers/organization-claim-fixtures.js";

// This edition trusts no portal and pins no SAMPLE project, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));
vi.mock("../src/lib/publicContact.js", async () => ({ ...(await import("./helpers/fictional-provider.js")).publicContactModule(), PUBLIC_POSTAL_ADDRESS: "100 Fixture Street, Testville" }));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project"));

vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));

const CRON = "c".repeat(40);
const HOOK = "https://hooks.slack.com/services/fixture/private/operator";
const PRIVATE_TEXT = "member@example.test";
const CASES = [
  ["engagement-delivery", engagement, "claim_engagement_delivery_batch", "Delivery queue is unavailable."],
  ["intake-topic-send-dispatch", intake, "claim_intake_topic_send_batch", "dispatch-unavailable"],
];

const cronRequest = (token = CRON) => ({
  method: "GET",
  headers: { host: "app.unionground.test", authorization: `Bearer ${token}` },
});
const reply = (data, status = 200) => Response.json(data, { status });
const alertCalls = () => fetch.mock.calls.filter(([url]) => String(url) === HOOK);
const flushAlerts = () => Promise.all(waitUntil.mock.calls.map(([promise]) => promise));

beforeEach(() => {
  stubClaimEnv({
    CRON_SECRET: CRON,
    VERCEL_ENV: "production",
    PUBLIC_INTEREST_RATE_LIMIT_SECRET: "r".repeat(40),
    ENGAGEMENT_EMAIL_WEBHOOK_URL: "https://mail.example.test/send",
    ENGAGEMENT_EMAIL_WEBHOOK_TOKEN: "provider-fixture",
    UG_ALERTS_SLACK_WEBHOOK_URL: HOOK,
  });
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-03T08:00:00Z"));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it.each(CASES)("%s reports a queue outage without forwarding the error or changing the reply", async (job, handler, rpc, error) => {
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    if (String(url) === HOOK) return reply({ ok: true });
    if (String(url).endsWith(rpc)) return reply({ message: PRIVATE_TEXT }, 503);
    throw new Error("Unexpected destination");
  }));
  expect(await run(handler, cronRequest())).toMatchObject({ status: 503, body: { error } });
  await flushAlerts();
  expect(alertCalls()).toHaveLength(1);
  const [, options] = alertCalls()[0];
  expect(options).toMatchObject({ method: "POST", redirect: "manual", credentials: "omit" });
  expect(JSON.parse(options.body).text).toContain(`job: ${job}`);
  expect(options.body).not.toContain(PRIVATE_TEXT);
});

it.each([
  ["an unconfirmed send", 9, null, 1, { recorded: true, state: "failed" }, "unknown", true],
  ["a retry the queue accepted", 13, 429, 1, { recorded: true, state: "queued" }, "retry", false],
  ["the last rate-limited attempt", 14, 429, 3, { recorded: true, state: "failed" }, "retry", true],
  ["an outcome the queue refused to record", 15, 202, 1, { recorded: false }, "sent", true],
])("handles alerts for %s while keeping the dispatch reply", async (_label, hour, providerStatus, attempt, outcome, count, shouldAlert) => {
  vi.setSystemTime(new Date(Date.UTC(2026, 11, 3, hour)));
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    const path = String(url);
    if (path === HOOK) return reply({ ok: true });
    if (path.endsWith("claim_intake_topic_send_batch")) return reply({ deliveries: [{
      token: 1, email: PRIVATE_TEXT, topic: "public_meetings", subject: "Private subject",
      body: "Private content", locale: "en", sendId: "private-send", id: "private-delivery", attempt,
    }] });
    if (path.endsWith("finish_intake_topic_send_delivery")) return reply(outcome);
    if (path.startsWith("https://api.resend.com/")) {
      if (providerStatus === null) throw new Error("No response");
      return reply({}, providerStatus);
    }
    throw new Error("Unexpected destination");
  }));
  expect(await run(intake, cronRequest())).toMatchObject({ status: 200, body: { ok: true, [count]: 1 } });
  await flushAlerts();
  expect(alertCalls()).toHaveLength(shouldAlert ? 1 : 0);
  if (!shouldAlert) return;
  const [, { body }] = alertCalls()[0];
  expect(body).toContain("intake-topic-send-dispatch");
  expect(body).not.toMatch(/member@example|Private subject|Private content|private-send|private-delivery/);
});

it("alerts when the claim settles a previous expired delivery even with no new work", async () => {
  vi.setSystemTime(new Date("2026-12-03T16:00:00Z"));
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    if (String(url) === HOOK) return reply({ ok: true });
    if (String(url).endsWith("claim_intake_topic_send_batch")) return reply({ deliveries: [], expired: 1 });
    throw new Error("Unexpected destination");
  }));
  expect(await run(intake, cronRequest())).toMatchObject({ status: 200, body: { ok: true, claimed: 0 } });
  await flushAlerts();
  expect(alertCalls()).toHaveLength(1);
});

it.each([
  ["an unavailable scheduler", 17, "run_due_organization_coordination_exports", 503, { error: "schedule_runner_unavailable" }],
  ["an unreadable queue", 18, "claim_organization_export_deliveries", 200, { processed: 1, deliveries: null, error: "delivery_worker_unavailable" }],
  ["an outcome that could not be recorded", 19, "complete_organization_export_delivery", 200, { processed: 1, deliveries: null, error: "delivery_worker_unavailable" }],
  ["a failed export email", 20, "https://api.resend.com/emails", 200, { processed: 1, deliveries: { failed: 1, delivered: 0, notConfigured: 0 } }],
])("alerts for %s without disclosing the export or changing the reply", async (_label, hour, failure, status, body) => {
  vi.setSystemTime(new Date(Date.UTC(2026, 11, 3, hour)));
  vi.stubEnv("RESEND_API_KEY", "provider-fixture");
  vi.stubEnv("NOTIFY_FROM_ADDRESS", "sender@example.test");
  const queue = [{
    runId: "private-run", organizationName: "Private organization", dataset: "members_directory",
    deliveryMode: "email_unset", recipient: { email: PRIVATE_TEXT, lang: "en" },
  }];
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    const path = String(url);
    if (path === HOOK) return reply({ ok: true });
    if (path.endsWith(failure)) return reply({ message: PRIVATE_TEXT }, 503);
    if (path.endsWith("run_due_organization_coordination_exports")) return reply({ processed: 1 });
    if (path.endsWith("claim_organization_export_deliveries")) return reply(queue.splice(0, 1));
    if (path.endsWith("complete_organization_export_delivery")) {
      const { p_run_id, p_status } = JSON.parse(options.body);
      return reply({ runId: p_run_id, status: p_status });
    }
    if (path === "https://api.resend.com/emails") return reply({ id: "private-message" });
    throw new Error("Unexpected destination");
  }));
  expect(await run(exportsJob, cronRequest())).toMatchObject({ status, body });
  await flushAlerts();
  expect(alertCalls()).toHaveLength(1);
  const [, options] = alertCalls()[0];
  expect(JSON.parse(options.body).text).toContain("job: organization-exports");
  expect(options.body).not.toMatch(/member@example|Private organization|private-run|members_directory|private-message/);
});

it.each([
  ["scheduler returned no count", 21, "scheduler", 503, { ok: false, error: "schedule_runner_unavailable" }],
  ["queue returned no list", 22, "queue", 200, { ok: true, processed: 1, deliveries: null, error: "delivery_worker_unavailable" }],
  ["queue returned an unknown delivery mode", 22.5, "mode", 200, { ok: true, processed: 1, deliveries: null, error: "delivery_worker_unavailable" }],
  ["completion returned a different run", 23, "completion", 200, { ok: true, processed: 1, deliveries: null, error: "delivery_worker_unavailable" }],
])("alerts when the export %s in a successful HTTP reply", async (_label, hour, badReply, status, body) => {
  vi.setSystemTime(new Date(Date.UTC(2026, 11, 3) + hour * 3_600_000));
  const runId = "private-run";
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    const path = String(url);
    if (path === HOOK) return reply({ ok: true });
    if (path.endsWith("run_due_organization_coordination_exports")) {
      return reply(badReply === "scheduler" ? { message: PRIVATE_TEXT } : { processed: 1 });
    }
    if (path.endsWith("claim_organization_export_deliveries")) {
      return reply(badReply === "queue" ? { message: PRIVATE_TEXT } : [
        { runId, deliveryMode: badReply === "mode" ? "unknown" : "sftp_unset" },
      ]);
    }
    if (path.endsWith("complete_organization_export_delivery")) {
      return reply({ runId: "another-export", status: "not_configured", note: PRIVATE_TEXT });
    }
    throw new Error("Unexpected destination");
  }));
  expect(await run(exportsJob, cronRequest())).toMatchObject({ status, body });
  if (badReply === "mode") {
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith("complete_organization_export_delivery"))).toBe(false);
  }
  await flushAlerts();
  expect(alertCalls()).toHaveLength(1);
  const { text } = JSON.parse(alertCalls()[0][1].body);
  expect(text).toContain("job: organization-exports");
  expect(text).not.toMatch(/member@example|private-run|another-export/);
});

it("keeps refused export calls, preview export failures and unset export transports quiet", async () => {
  vi.setSystemTime(new Date("2026-12-04T05:00:00Z"));
  const queue = [{ runId: "private-run", deliveryMode: "sftp_unset" }];
  const fetcher = vi.fn(async (url) => {
    const path = String(url);
    if (path === HOOK) return reply({ ok: true });
    if (path.endsWith("record_organization_exports_run")) return reply(true);
    if (path.endsWith("run_due_organization_coordination_exports")) {
      return process.env.VERCEL_ENV === "preview" ? reply({}, 503) : reply({ processed: 1 });
    }
    if (path.endsWith("claim_organization_export_deliveries")) return reply(queue.splice(0, 1));
    if (path.endsWith("complete_organization_export_delivery")) {
      return reply({ runId: "private-run", status: "not_configured" });
    }
    throw new Error("Unexpected destination");
  });
  vi.stubGlobal("fetch", fetcher);
  expect(await run(exportsJob, cronRequest("wrong"))).toMatchObject({ status: 401 });
  expect(fetcher).not.toHaveBeenCalled();
  vi.stubEnv("VERCEL_ENV", "preview");
  expect(await run(exportsJob, cronRequest())).toMatchObject({ status: 503 });
  vi.stubEnv("VERCEL_ENV", "production");
  expect(await run(exportsJob, cronRequest())).toMatchObject({ status: 200, body: { deliveries: { notConfigured: 1, failed: 0 } } });
  await flushAlerts();
  expect(alertCalls()).toHaveLength(0);
});

describe("Constant Contact scheduled alerts", () => {
  const organizationJob = "private-sync-job";
  const privateToken = "private-provider-token";
  const enableIntegration = () => {
    vi.stubEnv("CONSTANT_CONTACT_CLIENT_ID", "fixture-client");
    vi.stubEnv("CONSTANT_CONTACT_CLIENT_SECRET", "fixture-client-value");
    vi.spyOn(console, "error").mockImplementation(() => {});
  };
  const RECORDER = "record_constant_contact_sync_run";
  const runWrites = () => fetch.mock.calls
    .filter(([url]) => String(url).endsWith(RECORDER))
    .map(([, init]) => JSON.parse(init.body));
  const providerCalls = (failure, recorder = () => reply(true)) => vi.fn(async (url, init) => {
    const path = String(url);
    if (path === HOOK) return reply({ ok: true });
    if (path.endsWith(RECORDER)) return recorder(JSON.parse(init.body));
    if (path.endsWith(failure)) return reply({ message: PRIVATE_TEXT }, 503);
    if (path.endsWith("enqueue_due_constant_contact_sync") || path.endsWith("enqueue_constant_contact_sync")) return reply({ jobId: organizationJob });
    if (path.endsWith("claim_constant_contact_sync_job")) return reply({ jobId: organizationJob, refreshToken: privateToken });
    if (path.includes("authz.constantcontact.com")) return reply({ access_token: privateToken, token_type: "Bearer" });
    if (path.endsWith("list_constant_contact_sync_members")) return reply([{ memberId: "private-member", email: PRIVATE_TEXT }]);
    if (path.startsWith("https://api.cc.email/")) return reply({ message: PRIVATE_TEXT }, 503);
    if (path.endsWith("complete_constant_contact_sync_job")) return reply({ jobId: organizationJob, failed: 1, status: "warning" });
    throw new Error("Unexpected destination");
  });

  it.each([
    ["enqueue failure", 21, "enqueue_due_constant_contact_sync", 502, { ok: false, error: "worker_error" }, "could not queue"],
    ["worker failure", 22, "claim_constant_contact_sync_job", 502, { ok: false, error: "worker_error" }, "could not complete"],
    ["partial sync", 23, "no-rpc-failure", 207, { ok: false, jobId: organizationJob, failed: 1, status: "warning" }, "incomplete work"],
  ])("alerts for %s while keeping the response", async (_label, hour, failure, status, body, reason) => {
    enableIntegration();
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 3, hour)));
    vi.stubGlobal("fetch", providerCalls(failure));
    expect(await run(constantContact, cronRequest())).toMatchObject({ status, body });
    const writes = runWrites();
    expect(writes).toEqual([
      { p_run_id: expect.stringMatching(/^[a-f0-9-]{36}$/), p_status: "in_progress" },
      { p_run_id: writes[0]?.p_run_id, p_status: "failed" },
    ]);
    await flushAlerts();
    expect(alertCalls()).toHaveLength(1);
    const [, options] = alertCalls()[0];
    expect(JSON.parse(options.body).text).toContain("job: constant-contact-sync");
    expect(JSON.parse(options.body).text).toContain(reason);
    expect(options.body).not.toMatch(/member@example|private-sync-job|private-member|private-provider-token/);
  });

  it("only alerts for a missing backend when the scheduled caller is authenticated", async () => {
    vi.setSystemTime(new Date("2026-12-04T00:00:00Z"));
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const fetcher = vi.fn(async () => reply({ ok: true }));
    vi.stubGlobal("fetch", fetcher);
    expect(await run(constantContact, cronRequest("wrong"))).toMatchObject({ status: 503, body: { error: "not_configured" } });
    expect(fetcher).not.toHaveBeenCalled();
    expect(await run(constantContact, cronRequest())).toMatchObject({ status: 503, body: { error: "not_configured" } });
    await flushAlerts();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(alertCalls()).toHaveLength(1);
  });

  it("keeps manual sync failures, preview cron failures, refused cron calls and inactive syncs quiet", async () => {
    enableIntegration();
    const fetcher = providerCalls("claim_constant_contact_sync_job");
    vi.stubGlobal("fetch", fetcher);
    expect(await run(constantContact, cronRequest("wrong"))).toMatchObject({ status: 401 });
    expect(fetcher).not.toHaveBeenCalled();
    expect(await run(constantContact, {
      method: "POST", headers: cronRequest().headers, body: { action: "sync" },
    })).toMatchObject({ status: 502 });
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(await run(constantContact, cronRequest())).toMatchObject({ status: 502 });
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("CONSTANT_CONTACT_CLIENT_SECRET", "");
    expect(await run(constantContact, cronRequest())).toMatchObject({ status: 200, body: { skipped: "activation_unset" } });
    await flushAlerts();
    expect(alertCalls()).toHaveLength(0);
  });

  it("records idle and inactive Production ticks as completed runs and nothing for manual, preview or refused calls", async () => {
    vi.setSystemTime(new Date("2026-12-05T01:00:00Z"));
    enableIntegration();
    const fetcher = vi.fn(async (url) => {
      const path = String(url);
      if (path === HOOK) return reply({ ok: true });
      if (path.endsWith(RECORDER)) return reply(true);
      if (path.endsWith("enqueue_due_constant_contact_sync") || path.endsWith("enqueue_constant_contact_sync")) return reply({});
      if (path.endsWith("claim_constant_contact_sync_job")) return reply(null);
      throw new Error("Unexpected destination");
    });
    vi.stubGlobal("fetch", fetcher);
    expect(await run(constantContact, cronRequest("wrong"))).toMatchObject({ status: 401 });
    expect(await run(constantContact, {
      method: "POST", headers: { ...cronRequest().headers, authorization: "Bearer member-token" }, body: { action: "sync" },
    })).toMatchObject({ status: 200, body: { skipped: "no_queued_job" } });
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(await run(constantContact, cronRequest())).toMatchObject({ status: 200, body: { skipped: "no_queued_job" } });
    expect(runWrites()).toEqual([]);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await run(constantContact, cronRequest())).toMatchObject({ status: 200, body: { ok: true, skipped: "no_queued_job" } });
    vi.stubEnv("CONSTANT_CONTACT_CLIENT_SECRET", "");
    expect(await run(constantContact, cronRequest())).toMatchObject({ status: 200, body: { ok: true, skipped: "activation_unset" } });
    const writes = runWrites();
    expect(writes).toHaveLength(4);
    expect(writes[0].p_run_id).not.toBe(writes[2].p_run_id);
    for (let i = 0; i < writes.length; i += 2) {
      expect(writes[i]).toEqual({ p_run_id: expect.stringMatching(/^[a-f0-9-]{36}$/), p_status: "in_progress" });
      expect(writes[i + 1]).toEqual({ p_run_id: writes[i].p_run_id, p_status: "completed" });
    }
    await flushAlerts();
    expect(alertCalls()).toHaveLength(0);
  });

  it("alerts once when a healthy tick's run record cannot be confirmed", async () => {
    vi.setSystemTime(new Date("2026-12-05T03:00:00Z"));
    enableIntegration();
    vi.stubEnv("CONSTANT_CONTACT_CLIENT_SECRET", "");
    vi.stubGlobal("fetch", providerCalls("no-rpc-failure", ({ p_status }) => reply(p_status === "in_progress")));
    expect(await run(constantContact, cronRequest())).toMatchObject({ status: 200, body: { skipped: "activation_unset" } });
    await flushAlerts();
    expect(alertCalls()).toHaveLength(1);
    const { text } = JSON.parse(alertCalls()[0][1].body);
    expect(text).toContain("job: constant-contact-sync");
    expect(text).toContain("run record could not be confirmed");
  });

  it("keeps running quietly before the recorder migration is installed", async () => {
    vi.setSystemTime(new Date("2026-12-05T05:00:00Z"));
    enableIntegration();
    vi.stubEnv("CONSTANT_CONTACT_CLIENT_SECRET", "");
    vi.stubGlobal("fetch", providerCalls("no-rpc-failure", () => reply({ code: "PGRST202", message: "missing" }, 404)));
    expect(await run(constantContact, cronRequest())).toMatchObject({ status: 200, body: { skipped: "activation_unset" } });
    expect(runWrites()).toEqual([{ p_run_id: expect.any(String), p_status: "in_progress" }]);
    await flushAlerts();
    expect(alertCalls()).toHaveLength(0);
    expect(console.error).not.toHaveBeenCalled();
  });
});

it("keeps preview runs, refused callers, idle queues and an inactive engagement provider quiet", async () => {
  vi.setSystemTime(new Date("2026-12-04T06:00:00Z"));
  const fetcher = vi.fn(async (url) => {
    const path = String(url);
    if (path === HOOK) return reply({ ok: true });
    if (/record_(engagement_delivery|intake_topic_dispatch)_run$/.test(path)) return reply(true);
    if (path.endsWith("claim_engagement_delivery_batch")) return reply([]);
    if (path.endsWith("claim_intake_topic_send_batch")) {
      return process.env.VERCEL_ENV === "preview" ? reply({ message: PRIVATE_TEXT }, 503) : reply({ deliveries: [] });
    }
    throw new Error("Unexpected destination");
  });
  vi.stubGlobal("fetch", fetcher);
  vi.stubEnv("VERCEL_ENV", "preview");
  expect(await run(intake, cronRequest())).toMatchObject({ status: 503 });
  vi.stubEnv("VERCEL_ENV", "production");
  expect(await run(intake, cronRequest("wrong"))).toMatchObject({ status: 401 });
  expect(await run(intake, cronRequest())).toMatchObject({ status: 200 });
  expect(await run(engagement, cronRequest())).toMatchObject({ status: 200 });
  vi.stubEnv("ENGAGEMENT_EMAIL_WEBHOOK_TOKEN", undefined);
  expect(await run(engagement, cronRequest())).toMatchObject({ status: 503 });
  await flushAlerts();
  expect(alertCalls()).toHaveLength(0);
});

it("tries the next failing tick if Slack refuses, then limits repeats on that warm instance", async () => {
  vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
  const webhook = vi.fn().mockResolvedValueOnce(reply({}, 503)).mockResolvedValue(reply({ ok: true }));
  vi.stubGlobal("fetch", vi.fn(async (url) => String(url) === HOOK ? webhook() : reply({}, 503)));
  for (let index = 0; index < 3; index += 1) {
    expect(await run(engagement, cronRequest())).toMatchObject({ status: 503 });
    await flushAlerts();
  }
  expect(webhook).toHaveBeenCalledTimes(2);
});

it("keeps the dispatch failure when the operator channel is not configured", async () => {
  vi.setSystemTime(new Date("2026-12-03T11:00:00Z"));
  vi.stubEnv("UG_ALERTS_SLACK_WEBHOOK_URL", undefined);
  vi.stubGlobal("fetch", vi.fn(async () => reply({}, 503)));
  expect(await run(engagement, cronRequest())).toMatchObject({ status: 503, body: { error: "Delivery queue is unavailable." } });
  await flushAlerts();
  expect(fetch.mock.calls.filter(([url]) => !String(url).endsWith("record_engagement_delivery_run"))).toHaveLength(1);
});

it("does not send a duplicate when Slack might have accepted the first notice", async () => {
  vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    if (String(url) === HOOK) throw new DOMException("No reply", "TimeoutError");
    return reply({}, 503);
  }));
  expect(await run(engagement, cronRequest())).toMatchObject({ status: 503 });
  await flushAlerts();
  expect(await run(engagement, cronRequest())).toMatchObject({ status: 503 });
  await flushAlerts();
  expect(alertCalls()).toHaveLength(1);
});

it.each([
  ["provider acceptance without a confirmed sent outcome", 21, false, 204],
  ["a proposed suppression the database records as failed", 22, true, 200],
])("alerts on %s without exposing member data", async (_label, hour, suppressed, outcomeStatus) => {
  vi.setSystemTime(new Date(Date.UTC(2026, 11, 3, hour)));
  const deliveryId = "00000000-0000-4000-8000-000000000101";
  let claims = 0;
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    const path = String(url);
    if (path === HOOK) return reply({ ok: true });
    if (path.endsWith("claim_engagement_delivery_batch")) {
      return reply(claims++ === 0 ? [{ id: deliveryId, deliveryKind: "broadcast" }] : []);
    }
    if (path.endsWith("get_engagement_delivery_payload")) {
      return reply(suppressed
        ? { available: false, suppressed: true, reason: "recipient_opted_out" }
        : {
          available: true, email: PRIVATE_TEXT, locale: "en", subject: "Private subject", body: "Private content",
          path: "/m/messages", category: "announcements", unsubscribeToken: `${deliveryId}.announcements.1790000000.${"A".repeat(43)}`,
        });
    }
    if (path === "https://mail.example.test/send") return reply({}, 202);
    if (path.endsWith("complete_engagement_delivery")) {
      expect(JSON.parse(options.body)).toMatchObject({ p_delivery_id: deliveryId, p_success: !suppressed });
      return outcomeStatus === 204 ? new Response(null, { status: 204 }) : reply({ id: deliveryId, state: "failed" });
    }
    throw new Error("Unexpected destination");
  }));
  expect(await run(engagement, cronRequest())).toMatchObject({
    status: 503, body: { claimed: 1, sent: 0, failed: 1, suppressed: 0 },
  });
  expect(fetch.mock.calls.filter(([url]) => String(url) === "https://mail.example.test/send")).toHaveLength(suppressed ? 0 : 1);
  expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("complete_engagement_delivery"))).toHaveLength(1);
  await flushAlerts();
  expect(alertCalls()).toHaveLength(1);
  const { text } = JSON.parse(alertCalls()[0][1].body);
  expect(text).toContain("job: engagement-delivery");
  expect(text).not.toContain(deliveryId);
  expect(text).not.toMatch(/member@example|Private subject|Private content/);
});

describe("engagement and export run recording (#9562)", () => {
  const writes = (rpc) => fetch.mock.calls
    .filter(([url]) => String(url).endsWith(rpc))
    .map(([, init]) => JSON.parse(init.body));
  const expectRun = (rpc, statuses) => {
    const recorded = writes(rpc);
    expect(recorded).toHaveLength(statuses.length * 2);
    for (const [index, status] of statuses.entries()) {
      const [start, end] = recorded.slice(index * 2, index * 2 + 2);
      expect(start).toEqual({ p_run_id: expect.stringMatching(/^[a-f0-9-]{36}$/), p_status: "in_progress" });
      expect(end).toEqual({ p_run_id: start.p_run_id, p_status: status });
    }
    return recorded;
  };

  it("records idle, inactive and failed engagement ticks, and nothing from preview or refused calls", async () => {
    vi.setSystemTime(new Date("2026-12-05T07:00:00Z"));
    let queue = () => reply([]);
    const fetcher = vi.fn(async (url) => {
      const path = String(url);
      if (path === HOOK) return reply({ ok: true });
      if (path.endsWith("record_engagement_delivery_run")) return reply(true);
      if (path.endsWith("claim_engagement_delivery_batch")) return queue();
      throw new Error("Unexpected destination");
    });
    vi.stubGlobal("fetch", fetcher);
    expect(await run(engagement, cronRequest("wrong"))).toMatchObject({ status: 401 });
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(await run(engagement, cronRequest())).toMatchObject({ status: 200 });
    expect(writes("record_engagement_delivery_run")).toEqual([]);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await run(engagement, cronRequest())).toMatchObject({ status: 200, body: { claimed: 0 } });
    vi.stubEnv("ENGAGEMENT_EMAIL_WEBHOOK_TOKEN", undefined);
    expect(await run(engagement, cronRequest())).toMatchObject({ status: 503, body: { error: "Engagement email delivery is not activated." } });
    await flushAlerts();
    expect(alertCalls()).toHaveLength(0);
    vi.stubEnv("ENGAGEMENT_EMAIL_WEBHOOK_TOKEN", "provider-fixture");
    queue = () => reply({ message: PRIVATE_TEXT }, 503);
    expect(await run(engagement, cronRequest())).toMatchObject({ status: 503, body: { error: "Delivery queue is unavailable." } });
    const recorded = expectRun("record_engagement_delivery_run", ["completed", "completed", "failed"]);
    expect(new Set(recorded.map(({ p_run_id }) => p_run_id)).size).toBe(3);
    await flushAlerts();
    expect(alertCalls()).toHaveLength(1);
    expect(JSON.parse(alertCalls()[0][1].body).text).toContain("job: engagement-delivery");
  });

  it("records idle, unset-transport and failed export ticks, and nothing from preview or refused calls", async () => {
    vi.setSystemTime(new Date("2026-12-05T09:00:00Z"));
    let scheduler = () => reply({ processed: 0 });
    let queue = [{ runId: "private-run", deliveryMode: "sftp_unset" }];
    const fetcher = vi.fn(async (url) => {
      const path = String(url);
      if (path === HOOK) return reply({ ok: true });
      if (path.endsWith("record_organization_exports_run")) return reply(true);
      if (path.endsWith("run_due_organization_coordination_exports")) return scheduler();
      if (path.endsWith("claim_organization_export_deliveries")) return reply(queue.splice(0, 1));
      if (path.endsWith("complete_organization_export_delivery")) return reply({ runId: "private-run", status: "not_configured" });
      throw new Error("Unexpected destination");
    });
    vi.stubGlobal("fetch", fetcher);
    expect(await run(exportsJob, cronRequest("wrong"))).toMatchObject({ status: 401 });
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(await run(exportsJob, cronRequest())).toMatchObject({ status: 200 });
    queue = [{ runId: "private-run", deliveryMode: "sftp_unset" }];
    expect(writes("record_organization_exports_run")).toEqual([]);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await run(exportsJob, cronRequest())).toMatchObject({ status: 200, body: { deliveries: { notConfigured: 1, failed: 0 } } });
    expect(await run(exportsJob, cronRequest())).toMatchObject({ status: 200, body: { deliveries: { notConfigured: 0, failed: 0 } } });
    await flushAlerts();
    expect(alertCalls()).toHaveLength(0);
    scheduler = () => reply({ message: PRIVATE_TEXT }, 503);
    expect(await run(exportsJob, cronRequest())).toMatchObject({ status: 503, body: { error: "schedule_runner_unavailable" } });
    expectRun("record_organization_exports_run", ["completed", "completed", "failed"]);
    await flushAlerts();
    expect(alertCalls()).toHaveLength(1);
    expect(JSON.parse(alertCalls()[0][1].body).text).toContain("job: organization-exports");
  });

  it.each([
    ["engagement-delivery", engagement, "record_engagement_delivery_run", "claim_engagement_delivery_batch", []],
    ["organization-exports", exportsJob, "record_organization_exports_run", "run_due_organization_coordination_exports", { processed: 0 }],
  ])("%s alerts once when a healthy tick's run record cannot be confirmed", async (job, handler, rpc, work, idle) => {
    vi.setSystemTime(new Date(job === "engagement-delivery" ? "2026-12-05T11:00:00Z" : "2026-12-05T13:00:00Z"));
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      const path = String(url);
      if (path === HOOK) return reply({ ok: true });
      if (path.endsWith(rpc)) return reply(JSON.parse(init.body).p_status === "in_progress");
      if (path.endsWith(work)) return reply(idle);
      if (path.endsWith("claim_organization_export_deliveries")) return reply([]);
      throw new Error("Unexpected destination");
    }));
    expect(await run(handler, cronRequest())).toMatchObject({ status: 200 });
    await flushAlerts();
    expect(alertCalls()).toHaveLength(1);
    const { text } = JSON.parse(alertCalls()[0][1].body);
    expect(text).toContain(`job: ${job}`);
    expect(text).toContain("run record could not be confirmed");
  });

  it.each([
    ["engagement-delivery", engagement, "record_engagement_delivery_run", "claim_engagement_delivery_batch", []],
    ["organization-exports", exportsJob, "record_organization_exports_run", "run_due_organization_coordination_exports", { processed: 0 }],
  ])("%s keeps running quietly before the recorder migration is installed", async (job, handler, rpc, work, idle) => {
    vi.setSystemTime(new Date(job === "engagement-delivery" ? "2026-12-05T15:00:00Z" : "2026-12-05T17:00:00Z"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      const path = String(url);
      if (path === HOOK) return reply({ ok: true });
      if (path.endsWith(rpc)) return reply({ code: "PGRST202", message: "missing" }, 404);
      if (path.endsWith(work)) return reply(idle);
      if (path.endsWith("claim_organization_export_deliveries")) return reply([]);
      throw new Error("Unexpected destination");
    }));
    expect(await run(handler, cronRequest())).toMatchObject({ status: 200 });
    expect(writes(rpc)).toEqual([{ p_run_id: expect.any(String), p_status: "in_progress" }]);
    await flushAlerts();
    expect(alertCalls()).toHaveLength(0);
    expect(console.error).not.toHaveBeenCalled();
  });
});

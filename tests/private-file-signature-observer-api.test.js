// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../api/private-upload-signature-observer.js";
import { vercelCronTickHeaders } from "./helpers/vercelCronTick.js";

// This edition ships no approved site or backend, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://synthetic.supabase.co"));
vi.mock("../src/lib/sampleBackend.js", async (importOriginal) =>
  (await import("./helpers/b00-pinned-sample-backend.js")).pinnedSampleBackendModule(await importOriginal()));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "synthetic"));

const secret = "cron-test-secret-xxxxxxxxxxxxxxxxxxxxxxxx";
const started = Date.parse("2026-11-27T12:20:00Z");
const sample = "psgfictionalsample.supabase.co";
const saas = "synthetic.supabase.co";

function prepare({ disabled = false, pending = false } = {}) {
  vi.stubEnv("CRON_SECRET", secret);
  vi.stubEnv("VITE_SUPABASE_URL", `https://${saas}`);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-saas-service");
  vi.stubEnv("SAMPLE_SUPABASE_URL", `https://${sample}`);
  vi.stubEnv("SAMPLE_SUPABASE_SERVICE_ROLE_KEY", "synthetic-sample-service");
  vi.stubEnv("PRIVATE_FILE_SIGNATURE_GAP_DISABLED", disabled ? "1" : "");
  vi.useFakeTimers();
  vi.setSystemTime(started);
  const fetch = vi.fn(async (input, options) => {
    const url = new URL(input);
    if ([saas, sample].includes(url.hostname)) {
      if (url.pathname.endsWith("/private_upload_signature_observation")) {
        return Response.json({ now: new Date(started + (url.hostname === saas ? 0 : -1000)).toISOString() });
      }
      if (url.pathname.endsWith("/record_private_upload_signature_observation")) {
        const { p_agreed_version } = JSON.parse(options.body);
        return Response.json({ version: pending ? null : p_agreed_version, pendingVersion: pending ? 28195 : null,
          expiresAt: p_agreed_version === null ? null : new Date(started + 600000).toISOString() });
      }
    }
    const publisherTime = Math.floor(started / 1000) - 120;
    return Response.json({ Status: 0, Answer: [{
      type: 16, name: "current.cvd.clamav.net.", TTL: 1800, data: `1.4.7:63:28194:${publisherTime}:1:90:49192:339`,
    }] });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function tick(headers, method = "GET") {
  const response = {
    status(code) { this.code = code; return this; },
    setHeader() {},
    end(body) { this.body = JSON.parse(body); },
  };
  await handler({ method, headers }, response);
  return response;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const tickHeaders = vercelCronTickHeaders(secret, "*/5 * * * *");

it("allows only the authenticated cron to observe or commit publisher evidence", async () => {
  const fetch = prepare();
  expect((await tick({})).code).toBe(401);
  expect(fetch).not.toHaveBeenCalled();
  expect((await tick(tickHeaders)).body).toMatchObject({
    ok: true, surfaces: { saas: { version: 28194 }, demo: { version: 28194 } },
  });
  expect(fetch.mock.calls.map(([input]) => new URL(input).hostname))
    .toEqual([saas, sample, "dns.google", "cloudflare-dns.com", saas, sample]);
  const starts = fetch.mock.calls.slice(-2).map(([, options]) => JSON.parse(options.body).p_started_at);
  expect(starts).toEqual([new Date(started).toISOString(), new Date(started - 1000).toISOString()]);
});

it("the disable switch revokes on both surfaces and skips resolver calls", async () => {
  const fetch = prepare({ disabled: true });
  expect((await tick(tickHeaders)).body).toMatchObject({
    ok: true, surfaces: { saas: { outcome: "disabled" }, demo: { outcome: "disabled" } },
  });
  expect(fetch.mock.calls.map(([input]) => new URL(input).hostname)).toEqual([saas, sample, saas, sample]);
  for (const [, options] of fetch.mock.calls.slice(-2)) {
    expect(JSON.parse(options.body)).toMatchObject({ p_agreed_version: null, p_highest_report: null, p_published_at: null });
  }
});

it("reports an unresolved higher answer as a fault", async () => {
  prepare({ pending: true });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await tick(tickHeaders);
  expect(response.code).toBe(503);
  expect(response.body.surfaces.saas).toMatchObject({ version: null, pendingVersion: 28195, outcome: "higher-version-pending" });
  expect(console.error).toHaveBeenCalledOnce();
});

describe("signature observer run recording (#12637)", () => {
  const RECORD = "/rest/v1/rpc/record_private_upload_signature_observer_run";
  // Wraps prepare()'s fetch: answers the recorder and can fail the SAMPLE clock.
  function recording({ sampleDown = false, productionDown = false, resolverDown = false, versions = null, record = () => true, ...options } = {}) {
    const inner = prepare(options);
    const fetch = vi.fn(async (input, init) => {
      const url = new URL(input);
      if (url.pathname === RECORD) return Response.json(record(JSON.parse(init.body)));
      if (versions && !url.hostname.endsWith("supabase.co")) {
        const answer = await (await inner(input, init)).json();
        answer.Answer[0].data = answer.Answer[0].data.replace("28194", String(versions[url.hostname === "dns.google" ? 0 : 1]));
        return Response.json(answer);
      }
      if (resolverDown && url.hostname === "dns.google") return Response.json({}, { status: 503 });
      if ((sampleDown && url.hostname === sample) || (productionDown && url.hostname === saas)) return Response.json({ message: "private detail" }, { status: 503 });
      return inner(input, init);
    });
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }
  const writes = (fetch) => fetch.mock.calls
    .filter(([input]) => URL.canParse(input) && new URL(input).pathname === RECORD)
    .map(([input, init]) => ({ host: new URL(input).hostname, ...JSON.parse(init.body) }));
  const runOf = (fetch, status) => {
    const recorded = writes(fetch);
    expect(recorded).toEqual([
      { host: saas, p_run_id: expect.stringMatching(/^[a-f0-9-]{36}$/), p_status: "in_progress" },
      { host: saas, p_run_id: recorded[0]?.p_run_id, p_status: status },
    ]);
  };

  it("refuses an unsupported method without recording or observing", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const fetch = recording();
    expect((await tick(tickHeaders, "PUT")).code).toBe(405);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports an unconfirmed terminal record without losing the observation response", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetch = recording({ record: args => args.p_status === "in_progress" });
    expect((await tick(tickHeaders)).body).toMatchObject({ ok: true, surfaces: { saas: { outcome: "verified" } } });
    runOf(fetch, "completed");
    expect(logged.mock.calls).toEqual([["[private-upload-signature-observer]", { kind: "run_record_unconfirmed", status: "completed" }]]);
  });

  it("records nothing outside Production, or when Production is not configured", async () => {
    const fetch = recording();
    expect((await tick(tickHeaders)).code).toBe(200);
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await tick(tickHeaders);
    expect(writes(fetch)).toEqual([]);
  });

  it("records a healthy Production tick in the Production database before it reads the clocks", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const fetch = recording();
    expect((await tick(tickHeaders)).body).toMatchObject({ ok: true, surfaces: { saas: { outcome: "verified" } } });
    runOf(fetch, "completed");
    const paths = fetch.mock.calls.map(([input]) => new URL(input).pathname);
    expect(paths.indexOf(RECORD)).toBeLessThan(paths.findIndex((path) => path.endsWith("/private_upload_signature_observation")));
  });

  it("completes the run while a new version waits for the second resolver, and keeps its 503", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetch = recording({ pending: true });
    const response = await tick(tickHeaders);
    expect(response.code).toBe(503);
    expect(response.body.surfaces.saas.outcome).toBe("higher-version-pending");
    runOf(fetch, "completed");
  });

  it.each([
    ["the resolvers disagree", [28195, 28194], "completed"],
    ["both resolvers went back to an older version", [28193, 28193], "failed"],
  ])("with a version pending, records the run when %s", async (_, versions, status) => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetch = recording({ pending: true, versions });
    const response = await tick(tickHeaders);
    expect(response.code).toBe(503);
    expect(response.body.surfaces.saas.outcome).toBe("higher-version-pending");
    runOf(fetch, status);
  });

  it("fails the run when a version is pending because a resolver gives no answer", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetch = recording({ pending: true, resolverDown: true });
    const response = await tick(tickHeaders);
    expect(response.code).toBe(503);
    expect(response.body.surfaces.saas.outcome).toBe("higher-version-pending");
    runOf(fetch, "failed");
  });

  it("fails the run when Production cannot be observed", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetch = recording({ productionDown: true });
    const response = await tick(tickHeaders);
    expect(response.code).toBe(503);
    expect(response.body.surfaces.saas.outcome).toBe("unavailable");
    runOf(fetch, "failed");
  });

  it("keeps a SAMPLE-only fault's 503 and log but completes the Production run", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetch = recording({ sampleDown: true });
    const response = await tick(tickHeaders);
    expect(response.code).toBe(503);
    expect(response.body.surfaces).toMatchObject({ saas: { outcome: "verified" }, demo: { outcome: "unavailable" } });
    expect(logged).toHaveBeenCalledOnce();
    runOf(fetch, "completed");
  });

  it("keeps running quietly before the recorder migration is installed", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const inner = prepare();
    const fetch = vi.fn(async (input, init) => (new URL(input).pathname === RECORD
      ? Response.json({ code: "PGRST202", message: "missing" }, { status: 404 })
      : inner(input, init)));
    vi.stubGlobal("fetch", fetch);
    expect((await tick(tickHeaders)).code).toBe(200);
    expect(writes(fetch)).toEqual([{ host: saas, p_run_id: expect.any(String), p_status: "in_progress" }]);
    expect(console.error).not.toHaveBeenCalled();
  });
});

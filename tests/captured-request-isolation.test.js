// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://app.unionground.test/" }
// #12625: fake SDK waits and retries; the real client factories own observation.
import { afterEach, expect, it, vi } from "vitest";
import { buildProblemReport } from "../src/lib/problemReports.js";
import { bindTroubleshootingLogin, notePage, resetTroubleshootingCaptureForTests,
  setTroubleshootingCapture, troubleshootingTrail } from "../src/lib/troubleshootingCapture.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://fixtureproject.supabase.co"));

vi.mock("@supabase/supabase-js", () => ({
  createClient: (url, _key, options) => ({
    ...options,
    auth: {
      async getUser(label) {
        await Promise.resolve();
        const response = await options.global.fetch(url + "/auth/v1/user");
        return { label, status: response.status };
      },
    },
  }),
  navigatorLock: vi.fn(),
}));
vi.mock("../src/lib/exactSessionStorage.js", async original => ({
  ...await original(), sessionIDFromAccessToken: label => label?.split(":")[0],
}));

const origin = "https://fixtureproject.supabase.co";
const first = { user: { id: "actor-a" }, access_token: "visit-a:first" };
const second = { user: { id: "actor-a" }, access_token: "visit-b:first" };
afterEach(() => {
  resetTroubleshootingCaptureForTests();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([true, false])("isolates web setup and backoff; bounded=%s", async boundedTransport => {
  vi.stubEnv("VITE_APP_SURFACE", "saas");
  vi.stubEnv("VITE_SUPABASE_URL", origin);
  vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "fixtureproject");
  vi.stubEnv("VITE_UNIONGROUND_SUPABASE_REF", "fixtureproject");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_fixture_fixture");
  const { createCapturedAppSessionRpcClient, verifyCapturedAppSession } = await import("../src/lib/supabase.js");
  const sent = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", sent);
  const reports = vi.fn(() => ({ abortSignal: vi.fn() }));
  let active = first;
  const bind = session => {
    active = session;
    bindTroubleshootingLogin({
      operation: { userId: session.user.id, sessionLineage: session.access_token.split(":")[0], isCurrent: () => true },
      current: () => active, writer: { session: async () => active }, capture: () => ({ rpc: reports }),
    });
    notePage("w.cases");
  };
  const capture = session => createCapturedAppSessionRpcClient(session, { boundedTransport });
  const attempt = async client => {
    const label = await client.accessToken();
    const result = await client.global.fetch(origin + "/rest/v1/items", { method: "GET" });
    expect(result.status).toBe(503);
    return label;
  };
  bind(first);
  const client = capture(first);
  // A starts the SDK read. The login changes before fetch, with capture OFF.
  const pending = attempt(client);
  bind(second);
  expect(await pending).toBe(first.access_token);
  const voluntary = buildProblemReport({ page: "w.cases", trail: troubleshootingTrail, version: "web",
    platform: "web", category: "other", includeSteps: true });
  expect.soft(voluntary.trail.map(step => step.kind)).toEqual(["screen"]);
  setTroubleshootingCapture(true);
  // A late writer first constructs its client after B has already mounted.
  expect(await attempt(capture(first))).toBe(first.access_token);
  expect.soft(reports).not.toHaveBeenCalled();
  const retrying = capture(second);
  active = { ...second, access_token: "visit-b:refresh" };
  await attempt(retrying);
  expect(reports).toHaveBeenCalledTimes(1);
  expect(troubleshootingTrail.snapshot().at(-1)).toMatchObject({ status: 503 });
  bind({ user: { id: "actor-c" }, access_token: "visit-c:first" });
  // The SDK retries the old captured GET after its backoff, on the same page.
  expect(await attempt(retrying)).toBe(second.access_token);
  expect.soft(troubleshootingTrail.snapshot().map(step => step.kind)).toEqual(["screen"]);
  expect.soft(reports).toHaveBeenCalledTimes(1);
  await attempt(capture(active));
  expect(reports).toHaveBeenCalledTimes(2);
  expect(sent).toHaveBeenCalledTimes(5);
  // The cached verification client takes a different explicit identity per
  // call. Its construction-time login cannot prove ownership of later calls.
  const proof = verifyCapturedAppSession(active);
  bind(second);
  expect(await proof).toEqual({ label: "visit-c:first", status: 503 });
  expect(troubleshootingTrail.snapshot().map(step => step.kind)).toEqual(["screen"]);
  expect(reports).toHaveBeenCalledTimes(2);
});

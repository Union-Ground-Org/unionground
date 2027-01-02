// @vitest-environment node
//
// The clean-up of removed files may only call a file gone when Storage named
// it, and the demo portal's own key and secret may be shared with nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler, { malformedReport, sampleIsolationFailure } from "../api/task-files-reconcile.js";

// This edition ships no approved site or backend, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co", "https://psgfictionalsample.supabase.co"));
vi.mock("../src/lib/sampleBackend.js", async (importOriginal) =>
  (await import("./helpers/b00-pinned-sample-backend.js")).pinnedSampleBackendModule(await importOriginal()));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project"));

const SECRET = "cron-test-secret-xxxxxxxxxxxxxxxxxxxxxxxx";
const files = ["a/one.pdf", "a/two.pdf"].map((objectName) => ({ bucketId: "case-files", objectName }));
const report = (over = {}) => ({
  staleRowsRemoved: 0, pendingRowsClaimed: 0, removalRowsRetired: 0, removalObjectTotal: 0, staleRowsSkippedBlind: 0,
  objectDeletes: files, expectedObjectsRemaining: [], objectDeleteTotal: files.length, orphanObjects: [], orphanTotal: 0,
  ranAt: "2026-08-05T04:37:00Z", ...over,
});

// One sweep in which Storage answers the deletion with `answer`.
async function sweep(answer, after = report({ objectDeletes: [], objectDeleteTotal: 0 })) {
  let calls = 0;
  const asked = [];
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (String(url).includes("/storage/v1/object/")) { asked.push(JSON.parse(init.body).prefixes); if (answer instanceof Error) throw answer; return new Response(typeof answer === "string" ? answer : JSON.stringify(answer), { status: 200 }); }
    return Response.json(calls++ ? after : report());
  }));
  const out = {};
  await handler({ method: "POST", headers: { authorization: `Bearer ${SECRET}` } }, {
    status(code) { out.status = code; return this; }, setHeader() {}, end(text) { out.body = JSON.parse(text); },
  });
  return { ...out, asked };
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("VITE_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-value");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("what counts as a deleted file", () => {
  const names = files.map(({ objectName }) => ({ name: objectName }));

  it("is one that Storage named, and nothing else", async () => {
    expect(await sweep(names)).toMatchObject({ status: 200, asked: [files.map(({ objectName }) => objectName)], body: { requestedObjects: 2, deletedObjects: 2, remainingOrphans: 0 } });
  });

  it.each([
    ["no list", { message: "done" }],
    ["broken text", "{"],
    ["an empty entry", [...names, null]],
    ["an entry without a name", [names[0], { id: 2 }]],
    ["a name that is not text", [names[0], { name: 7 }]],
    ["a list as an entry", [names[0], [names[1]]]],
    ["the same file twice", [names[0], names[0]]],
    ["a file nobody asked for", [...names, { name: "b/other.pdf" }]],
  ])("is not one after %s", async (_, answer) => {
    const { status, body } = await sweep(answer);
    expect(status).toBe(502);
    expect(body).toMatchObject({ deletedObjects: 0, alreadyAbsentObjects: 0, error: "1 object-delete batch(es) failed" });
  });

  it("is not one the database still finds afterwards", async () => {
    const { status, body } = await sweep(names, report({ objectDeletes: [], objectDeleteTotal: 0, expectedObjectsRemaining: [files[1]] }));
    expect(status).toBe(502);
    expect(body).toMatchObject({ deletedObjects: 1, remainingOrphans: 1 });
  });

  it.each(["TimeoutError", "AbortError", "TypeError"])("is one the database no longer finds after a lost answer (%s)", async (name) => {
    const { status, body } = await sweep(Object.assign(new Error("lost"), { name }));
    expect(status).toBe(200);
    expect(body).toMatchObject({ deletedObjects: 0, alreadyAbsentObjects: 2 });
  });
});

describe("the list of files to delete", () => {
  it.each([
    ["a bucket outside the private ones", { bucketId: "avatars", objectName: "a.png" }],
    ["no name", { bucketId: "case-files", objectName: "" }],
    ["a name that is too long", { bucketId: "case-files", objectName: "x".repeat(1025) }],
    ["a name with a zero byte", { bucketId: "case-files", objectName: "a\0b" }],
    ["text instead of a file", "case-files/a"],
    ["nothing", null],
    ["a list", ["case-files", "a"]],
  ])("is refused whole when it holds %s", (_, entry) => {
    expect(malformedReport(report())).toBe(false);
    expect(malformedReport(report({ objectDeletes: [...files, entry], objectDeleteTotal: 3 }))).toBe(true);
  });

  it.each([
    [null], ["text"], [7], [[]], [undefined],
  ])("is refused when the whole answer is %j", (answer) => expect(malformedReport(answer)).toBe(true));

  it.each(["", 7, null, "today", "x2026-08-05T04:37:00Z", "2026-08-05T04:37:00Zx", "2026-08-05T04:37:00", "2026-13-45T04:37:00Z"])("is refused with the time %j", (ranAt) => {
    expect(malformedReport(report({ ranAt }))).toBe(true);
  });
});

describe("the demo portal's own key and secret", () => {
  const url = "https://psgfictionalsample.supabase.co";
  const env = { SAMPLE_TASK_FILES_RECONCILE_SECRET: "s".repeat(48), VITE_SUPABASE_URL: "https://project.supabase.co", UNIONGROUND_SUPABASE_PROJECT_REF: "project", VITE_SUPABASE_PUBLISHABLE_KEY: "live-public", SUPABASE_SERVICE_ROLE_KEY: "live-service" };
  const demo = { url, serviceRoleKey: "demo-service", publishableKey: "demo-public" };

  it("are accepted when they are only theirs", () => expect(sampleIsolationFailure(demo, env)).toBeNull());

  it.each([
    ["no address", { url: "" }, {}],
    ["another address", { url: "https://other.supabase.co" }, {}],
    ["no key", { serviceRoleKey: "" }, {}],
    ["the live service key", { serviceRoleKey: "live-service" }, {}],
    ["the live public key", { serviceRoleKey: "live-public" }, {}],
    ["its own public key", { serviceRoleKey: "demo-public" }, {}],
    ["the live database's address", {}, { VITE_SUPABASE_URL: url, UNIONGROUND_SUPABASE_PROJECT_REF: "psgfictionalsample" }],
  ])("are refused with %s", (_, backend, more) => {
    expect(sampleIsolationFailure({ ...demo, ...backend }, { ...env, ...more })).toBe("sample_backend_isolation_required");
  });

  it.each(["CRON_SECRET", "SAMPLE_NOTIFICATION_DISPATCH_SECRET", "SAMPLE_INTEGRATION_DISPATCH_SECRET", "INTEGRATION_DISPATCH_SECRET", "VITE_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SERVICE_ROLE_KEY"])("are refused when the secret is also %s", (name) => {
    expect(sampleIsolationFailure(demo, { ...env, [name]: env.SAMPLE_TASK_FILES_RECONCILE_SECRET })).toBe("sample_reconcile_secret_isolation_required");
  });

  it.each([["publishableKey"], ["serviceRoleKey"]])("are refused when the secret is also the demo %s", (name) => {
    expect(sampleIsolationFailure({ ...demo, [name]: env.SAMPLE_TASK_FILES_RECONCILE_SECRET }, env)).toBe("sample_reconcile_secret_isolation_required");
  });

  it.each([["too short", "s".repeat(31)], ["too long", "s".repeat(513)], ["a placeholder", `replace-with-${"s".repeat(40)}`], ["an example value", `example-${"s".repeat(40)}`], ["with a line break", `${"s".repeat(40)}\n`], ["with a delete sign", `${"s".repeat(40)}\x7f`]])("never open the door with a secret that is %s", async (_, secret) => {
    vi.stubEnv("SAMPLE_SUPABASE_URL", url);
    vi.stubEnv("SAMPLE_SUPABASE_SERVICE_ROLE_KEY", "demo-service");
    vi.stubEnv("SAMPLE_TASK_FILES_RECONCILE_SECRET", secret);
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    const out = {};
    await handler({ method: "POST", headers: { host: "unionground.invalid", authorization: `Bearer ${secret}` } }, { status(code) { out.status = code; return this; }, setHeader() {}, end() {} });
    // A demo with no usable secret does not say the address exists.
    expect([401, 403, 404]).toContain(out.status);
    expect(fetched).not.toHaveBeenCalled();
  });
});

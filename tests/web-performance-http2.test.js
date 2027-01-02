// @vitest-environment node
// OPS-UG-SCHEDULED-PROOF-8040-RUN-51102378482 (#8040): the speed check
// serves the build over HTTP/2, as the live site does, and fails if it did not.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { X509Certificate, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { assertHttp2Requests, assertMeasuredSite, createRunCertificate, startHttp2Preview, trustFlag } from "../scripts/lib/web-performance-http2.mjs";
import { assertRightPage, evaluateWebPerformanceBudget, isolatedWebPerformanceEnv, missingBudgetCeilings, summarizeSamples } from "../scripts/lib/web-performance-budget.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

const config = JSON.parse(readFileSync("config/web-performance-budgets.json", "utf8"));
const ORIGIN = "https://127.0.0.1:1";

describe("the protocol guard", () => {
  const h2 = { url: `${ORIGIN}/m`, protocol: "h2" };
  it("passes only when every request to the site used HTTP/2", () => {
    expect(() => assertHttp2Requests([h2, { url: "data:image/png;base64,x", protocol: "data" }], ORIGIN, "cold")).not.toThrow();
    expect(() => assertHttp2Requests([h2, { url: `${ORIGIN}/assets/a.js`, protocol: "http/1.1" }], ORIGIN, "cold")).toThrow("cold: 1 of 2 requests did not use HTTP/2 (http/1.1: /assets/a.js)");
    expect(() => assertHttp2Requests([{ url: `${ORIGIN}/m` }], ORIGIN, "cold")).toThrow(/no protocol recorded/);
  });
  it("does not take silence for proof", () => {
    expect(() => assertHttp2Requests([], ORIGIN, "cold")).toThrow(/unproven/);
    expect(() => assertHttp2Requests([{ url: "https://127.0.0.1:2/", protocol: "h2" }], ORIGIN, "cold")).toThrow(/unproven/);
  });
});

describe("the certificate of a run", () => {
  it("is new each time, for this machine only, and leaves no file behind", () => {
    // A folder of its own: another run of this file may share the machine's.
    const own = mkdtempSync(join(tmpdir(), "ug-perf-certificates-"));
    vi.stubEnv("TMPDIR", own);
    const [one, two] = [createRunCertificate(), createRunCertificate()];
    expect(one.key).not.toBe(two.key);
    expect(trustFlag(one)).not.toBe(trustFlag(two));
    expect(trustFlag(one)).toBe(`--ignore-certificate-errors-spki-list=${one.publicKeyHash}`);
    const read = new X509Certificate(one.cert);
    expect(read.subjectAltName).toBe("IP Address:127.0.0.1");
    expect(new Date(read.validTo) - new Date(read.validFrom)).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
    expect(tmpdir()).toBe(own);
    expect(readdirSync(own)).toEqual([]);
    vi.unstubAllEnvs();
    rmSync(own, { recursive: true });
  });
  it("is the only thing trusted: certificate checks stay on, and no key is stored", () => {
    const source = ["scripts/run-web-performance-budgets.mjs", "scripts/lib/web-performance-http2.mjs", "scripts/lib/web-performance-preview.mjs"].map((path) => readFileSync(path, "utf8")).join("\n");
    expect(source).not.toMatch(/--ignore-certificate-errors(?!-spki-list=)|NODE_TLS_REJECT_UNAUTHORIZED|rejectUnauthorized/);
    expect(source).not.toMatch(/BEGIN (?:EC )?PRIVATE KEY/);
  });
});

describe("the right page", () => {
  const page = { id: "p", shows: "Only this page says so" };
  it("counts only when its own line is on it, and never for a page that did not load", () => {
    expect(() => assertRightPage("Menu Only  this\npage says so. More", page, "cold")).not.toThrow();
    expect(() => assertRightPage("Union Ground didn't load Try again", page, "cold")).toThrow(/p \(cold\): the page did not load/);
    expect(() => assertRightPage("Only this page says so. This page didn’t load", page, "cold")).toThrow(/did not load/);
    for (const other of ["Sign in", "", undefined]) expect(() => assertRightPage(other, page, "cold")).toThrow(/does not show "Only this page says so"/);
    expect(() => assertRightPage("anything", { id: "p" }, "cold")).toThrow(/no line is configured/);
  });
  it("has a line of its own for each of the four pages, in the words the site uses today", () => {
    const words = ["src/lib/i18n/locales/en/auth.js", "src/lib/i18n/locales/en/pageExplainer.js", "src/lib/i18n/locales/en/home.js"].map((path) => readFileSync(path, "utf8")).join("\n");
    expect(new Set(config.scenarios.map(({ shows }) => shows)).size).toBe(4);
    for (const { id, shows } of config.scenarios) expect(words, id).toContain(shows);
    const unnamed = structuredClone(config);
    delete unnamed.scenarios[2].shows;
    expect(missingBudgetCeilings(unnamed)).toEqual(["scenarios[2].shows"]);
  });
});

describe("each page's own time ceiling", () => {
  it("is never looser than its profile's, for every page and mode", () => {
    for (const scenario of config.scenarios) for (const mode of ["cold", "warm"]) {
      const own = config.timeCeilings.scenarios[scenario.id][mode].lcpMs;
      expect(own).toBeGreaterThan(0);
      expect(own).toBeLessThan(config.profiles[scenario.profile].budgets.lcpMs);
    }
  });
  it("leaves room above the slowest measured round: 15 percent, at least 150 ms, up to the next 50", () => {
    for (const { cold, warm } of Object.values(config.timeCeilings.scenarios)) for (const { measured, lcpMs } of [cold, warm]) {
      expect(measured.slowestLcpMs).toBeGreaterThanOrEqual(measured.lcpMs);
      expect(lcpMs).toBe(Math.ceil(Math.max(measured.slowestLcpMs * 1.15, measured.slowestLcpMs + 150) / 50) * 50);
    }
  });
  // The weekly job runs this before it measures; a red self-test stops the job.
  it("passes the check's own self-test, which rejects one millisecond over each of them", () => {
    const output = execFileSync(process.execPath, ["scripts/run-web-performance-budgets.mjs", "--self-test"], { encoding: "utf8" });
    expect(output).toContain("self-test PASS");
    for (const [id, limits] of Object.entries(config.timeCeilings.scenarios)) for (const mode of ["cold", "warm"]) {
      expect(output).toContain(`self-test rejected: ${id}/${mode} LCP ${limits[mode].lcpMs + 1} exceeded ${limits[mode].lcpMs}`);
    }
  }, runnerTimeout(30_000));
});

// The runner's own Lighthouse pass, in a real browser, on a small page.
describe("the measurement itself", () => {
  const LIMIT = runnerTimeout(120_000);
  const env = isolatedWebPerformanceEnv(process.env, "demo");
  const scenario = config.scenarios.find((entry) => entry.id === "sample-member-mobile"); // the widest limit: a busy machine cannot push a quick page over it
  const profile = config.profiles[scenario.profile];
  const here = { id: "test-page", shows: "The page a visitor came for stands here" };
  const page = (script) => `<!doctype html><title>t</title><body><script src="/${script}"></script></body>`;
  const draws = 'document.body.insertAdjacentHTML("beforeend", "<h1 style=font-size:90px>The page a visitor came for stands here</h1>");';
  let runner, site, certificate, preview, chrome, old;

  beforeAll(async () => {
    // The browser every other browser test starts. The full Chrome the weekly
    // job uses needs system libraries a test machine may not have.
    const server = await chromium.launchServer({ headless: true });
    vi.stubEnv("CHROME_PATH", server.process().spawnfile);
    await server.close();
    runner = await import("../scripts/run-web-performance-budgets.mjs");
    site = mkdtempSync(join(tmpdir(), "ug-perf-site-"));
    writeFileSync(join(site, "index.html"), page("quick.js"));
    writeFileSync(join(site, "slow.html"), page("slow.js"));
    writeFileSync(join(site, "quick.js"), draws);
    // Made slower on purpose: five megabytes that do not compress, before anything is drawn.
    writeFileSync(join(site, "slow.js"), `/*${randomBytes(3_750_000).toString("base64")}*/${draws}`);
    certificate = createRunCertificate();
    preview = await startHttp2Preview({ root: resolve("."), env, port: await runner.freePort(), certificate, outDir: site });
    // The same page and certificate over the old protocol.
    old = createServer({ key: certificate.key, cert: certificate.cert }, (request, response) => {
      const file = join(site, request.url === "/" ? "index.html" : request.url);
      if (!existsSync(file)) { response.statusCode = 404; response.end(); return; }
      response.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" : "text/html");
      response.end(readFileSync(file));
    });
    await new Promise((ready) => { old.listen(0, "127.0.0.1", ready); });
    chrome = await runner.launchChrome(certificate);
  }, BROWSER_HOOK_TIMEOUT);
  afterAll(async () => {
    vi.unstubAllEnvs();
    try { chrome?.kill(); } catch { /* already gone */ }
    old?.close();
    await preview?.close();
    if (site) rmSync(site, { recursive: true, force: true });
  }, LIMIT);

  const judge = (sample) => evaluateWebPerformanceBudget({
    config: { ...config, modes: ["cold"], scenarios: [scenario] },
    bundles: [{ surface: scenario.surface, rawBytes: 1, gzipBytes: 1 }],
    groups: [{ id: scenario.id, mode: "cold", profile: scenario.profile, metrics: summarizeSamples(Array.from({ length: config.runsPerMode }, () => ({ ...sample, inpMs: 16, firstPaintRawBytes: 1, firstPaintGzipBytes: 1 }))) }],
  });

  it("measures over HTTP/2, passes a quick page and turns red for one made slower on purpose", async () => {
    const quick = await runner.lighthouseSample(`${preview.origin}/`, profile, chrome, "cold", here);
    expect(judge(quick).failures).toEqual([]);
    const slow = await runner.lighthouseSample(`${preview.origin}/slow.html`, profile, chrome, "cold", here);
    expect(slow.lcpMs).toBeGreaterThan(quick.lcpMs + 2000);
    expect(judge(slow).failures.join("\n")).toMatch(/sample-member-mobile\/cold LCP [\d.]+ exceeded/);
  }, LIMIT);

  // HTTP/2 sends no Host header. The first version of this check measured
  // "Union Ground didn't load" on the public pages because of that.
  it("serves the site that knows its own address, and refuses to measure one that does not", async () => {
    const demo = { surface: "demo", configured: false };
    await expect(assertMeasuredSite(preview.origin, certificate, demo)).resolves.toBeUndefined();
    await expect(assertMeasuredSite(preview.origin, certificate, { surface: "saas", configured: true })).rejects.toThrow(/surface demo, configured false/);
  }, LIMIT);

  it("reads the page that was measured, not the same address loaded once more", async () => {
    // Shows its line on the first load of a tab only.
    writeFileSync(join(site, "once.html"), page("once.js"));
    writeFileSync(join(site, "once.js"), `if (!sessionStorage.seen) { sessionStorage.seen = 1; ${draws} } else document.body.append("Loading");`);
    await expect(runner.lighthouseSample(`${preview.origin}/once.html`, profile, chrome, "cold", here)).resolves.toMatchObject({ lcpMs: expect.any(Number) });
  }, LIMIT);

  it("fails when another page than the one we mean was measured", async () => {
    await expect(runner.lighthouseSample(`${preview.origin}/`, profile, chrome, "cold", { id: "test-page", shows: "Your Steward home" })).rejects.toThrow(/does not show "Your Steward home" but "The page a visitor came for/);
  }, LIMIT);

  it("fails when the site falls back to the old protocol", async () => {
    await expect(runner.lighthouseSample(`https://127.0.0.1:${old.address().port}/`, profile, chrome, "cold", here)).rejects.toThrow(/requests did not use HTTP\/2 \(http\/1\.1/);
  }, LIMIT);
});

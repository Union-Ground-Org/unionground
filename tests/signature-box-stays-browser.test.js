// @vitest-environment node
// BUG-UG-WEBSITE-SIGNATURES-ARE-SAVED-WITH-A-HOOK-20261224: the line
// that says why Clear waits went at the first touch, the box moved up under
// the pointer, and every first stroke was saved with a hook. Drawn here in a
// real browser: a level line must be saved as a level line.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as playwright from "@playwright/test";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { t } from "../src/lib/i18n.js";
import "../src/lib/i18n/allLanguages.js";

// Chromium in CI; SIGNATURE_BOX_BROWSER=webkit or firefox repeats it by hand.
const engine = process.env.SIGNATURE_BOX_BROWSER || "chromium";
let browser;
let server;
let origin;
let cache;

beforeAll(async () => {
  cache = await mkdtemp(join(tmpdir(), "signature-box-"));
  server = await createServer({
    configFile: false, envFile: false, root: fileURLToPath(new URL("..", import.meta.url)),
    cacheDir: cache, plugins: [react()], logLevel: "error",
    optimizeDeps: { entries: ["tests/fixtures/signature-box-browser.html"] },
    server: { host: "127.0.0.1", port: 0, watch: null },
  });
  await server.listen();
  await server.warmupRequest("/tests/fixtures/signature-box-browser.jsx");
  await server.waitForRequestsIdle();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await playwright[engine].launch({ headless: true });
}, BROWSER_HOOK_TIMEOUT);

afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (cache) await rm(cache, { recursive: true, force: true });
}, BROWSER_HOOK_TIMEOUT);

// One finger or the mouse, along the same points.
async function hand(page, context, touch) {
  if (!touch) return { down: async (x, y) => { await page.mouse.move(x, y); await page.mouse.down(); }, move: (x, y) => page.mouse.move(x, y), up: () => page.mouse.up() };
  const cdp = await context.newCDPSession(page);
  const send = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  return { down: (x, y) => send("touchStart", [{ x, y }]), move: (x, y) => send("touchMove", [{ x, y }]), up: () => send("touchEnd", []) };
}

const twoFrames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

const cases = ["form", "cosign"].flatMap((place) => ["en", "es"].flatMap((lang) => [[1280, false], [390, false], [390, true]]
  .filter(([, touch]) => !touch || engine === "chromium")
  .map(([width, touch]) => ({ place, lang, width, touch }))));

it.each(cases)("saves a level line as it was drawn: $place, $lang, $width px, touch $touch", async ({ place, lang, width, touch }) => {
  const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: touch, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/tests/fixtures/signature-box-browser.html?place=${place}&lang=${lang}`);
    if (place === "cosign") await page.getByRole("button", { name: t(lang, "forms.cosign.accept"), exact: true }).click();
    const canvas = page.locator("canvas.form-signature__canvas");
    await canvas.evaluate((node) => node.scrollIntoView({ block: "end" }));
    await twoFrames(page);
    const before = await canvas.boundingBox();
    const y = before.y + before.height / 2;
    const finger = await hand(page, context, touch);
    await finger.down(before.x + 40, y);
    await twoFrames(page);
    for (let step = 1; step <= 8; step += 1) await finger.move(before.x + 40 + step * 20, y);
    await finger.up();
    await twoFrames(page);
    const after = await canvas.boundingBox();
    expect(Math.abs(after.y - before.y)).toBeLessThan(1);

    const consent = page.locator(".form-filing__consent input");
    await consent.check();
    await page.getByRole("button", { name: t(lang, place === "form" ? "forms.filing.saveSignature" : "forms.cosign.signAccept"), exact: true }).click();
    const strokes = await page.waitForFunction(() => window.savedStrokes).then((held) => held.jsonValue());
    expect(strokes).toHaveLength(1);
    expect(strokes[0].length).toBeGreaterThan(2);
    const heights = strokes[0].map((point) => point.y);
    // The pad's grid has 1,000 steps from top to bottom.
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(8);
  } finally { await context.close(); }
}, 60_000);

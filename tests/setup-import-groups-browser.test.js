// @vitest-environment node
// #9491: what an Admin reads before a structure is created, in the four looks, English and Spanish: readable at
// full width and at 200% and 400%, reached by keyboard, with nothing cut off. Fictional records only.
import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium, expect as browserExpect } from "@playwright/test";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { t } from "../src/lib/i18n.js";
import "../src/lib/i18n/allLanguages.js";
let browser, server, origin, cache;
beforeAll(async () => {
  cache = await mkdtemp(join(tmpdir(), "setup-import-groups-"));
  server = await createServer({ configFile: false, envFile: false, root: process.cwd(), cacheDir: cache, plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null } });
  await server.listen(); origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); await server?.close(); if (cache) await rm(cache, { recursive: true, force: true }); });

const LOOKS = ["union-ground", "fern", "aubergine-gold", "cobalt-signal"];
for (const theme of LOOKS) for (const lang of ["en", "es"]) {
  it(`shows what Create will do, readable and by keyboard, in ${theme}/${lang}`, async () => {
    const word = (key, values) => t(lang, `unions.setup.${key}`, values);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      const refused = theme === "union-ground" ? "&refused=1" : "";
      await page.goto(`${origin}/tests/fixtures/setup-import-groups-browser.html?theme=${theme}&lang=${lang}${refused}`);
      await page.getByRole("radio", { name: word("choicePublicRecord") }).check();
      await page.getByLabel(word("searchLabel")).fill("Fictional");
      await page.keyboard.press("Enter");
      await page.getByRole("radio", { name: "Fictional Workers" }).click();
      await page.getByRole("button", { name: word("importButton") }).click();
      await page.getByLabel(word("authority")).fill("Fictional board");
      await page.getByRole("button", { name: word("dryRunButton", { count: 6 }) }).press("Enter");
      const plan = page.getByRole("region", { name: word("plan.title") });
      await browserExpect(page.getByRole("heading", { name: word("plan.title") })).toBeFocused();
      // 640 and 320 px are a 1280 px window at 200% and 400%.
      for (const width of [1440, 640, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        const metrics = await plan.evaluate(section => {
          const linear = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
          const rgb = s => s.match(/[\d.]+/g).map(Number);
          const lum = a => a.slice(0, 3).map(linear).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
          const bg = node => { for (let n = node; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length === 3 || c[3] >= .999) return c; } return [255, 255, 255]; };
          const ratio = (fg, back) => { const a = lum(fg), b = lum(back); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); };
          const nodes = [...section.querySelectorAll("*")].filter(n => n.getClientRects().length && [...n.childNodes].some(c => c.nodeType === Node.TEXT_NODE && c.textContent.trim()));
          return {
            text: nodes.map(n => ({ label: n.textContent.trim(), ratio: ratio(rgb(getComputedStyle(n).color), bg(n)), size: parseFloat(getComputedStyle(n).fontSize), cut: n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== "inline" })),
            summaries: [...section.querySelectorAll("summary")].map(n => n.getBoundingClientRect().height),
            overflow: document.documentElement.scrollWidth > innerWidth,
          };
        });
        expect(metrics.overflow, `${width}`).toBe(false);
        expect(metrics.text.length).toBeGreaterThan(15);
        for (const item of metrics.text) { expect(item.ratio, item.label).toBeGreaterThanOrEqual(4.5); expect(item.size, item.label).toBeGreaterThanOrEqual(11); expect(item.cut, item.label).toBe(false); }
        for (const height of metrics.summaries) expect(height).toBeGreaterThanOrEqual(44);
        if (process.env.SETUP_GROUPS_PROOF_DIR) {
          await mkdir(process.env.SETUP_GROUPS_PROOF_DIR, { recursive: true });
          await plan.screenshot({ path: join(process.env.SETUP_GROUPS_PROOF_DIR, `${theme}-${lang}-${width}.png`) });
        }
      }
      // Tab goes from the heading through the parts, and Enter folds one.
      await page.getByRole("heading", { name: word("plan.title") }).focus();
      await page.keyboard.press("Tab");
      const first = plan.locator("summary").first();
      await browserExpect(first).toBeFocused();
      await page.keyboard.press("Enter");
      await browserExpect(plan.locator("details").first()).not.toHaveAttribute("open", "");
      await page.keyboard.press("Enter");
      if (refused) {
        await page.keyboard.press("Tab");
        await browserExpect(plan.getByRole("link", { name: "Fleet" })).toBeFocused();
        await page.keyboard.press("Enter");
        await browserExpect(page.locator("#setup-row-t-fleet")).toBeFocused();
        await browserExpect(page.getByRole("button", { name: word("plan.confirm", { count: 4, moves: 1 }) })).toBeDisabled();
      } else {
        await browserExpect(plan.getByText(word("plan.move", { count: 1 }), { exact: true })).toBeVisible();
      }
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  }, 60000);
}

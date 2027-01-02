// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

let browser;
const sheets = ["sg-tokens.css", "styles.css", "fern-theme.css", "components/button.css", "alt/styles/design.css"];
const css = (await Promise.all(sheets.map(file => readFile(new URL(`../src/${file}`, import.meta.url), "utf8")))).join("\n").replaceAll(/url\("\/assets\/([^"/]+\.woff2)"\)/g, (_, file) => `url("data:font/woff2;base64,${readFileSync(new URL(`../public/assets/${file}`, import.meta.url)).toString("base64")}")`);
const markup = `<main class="sg-app ugalt" data-workspace-theme="union-ground" style="padding:24px;min-height:100vh">
  <header class="home-ph"><h1>Steward requests <span>this week</span></h1></header>
  <section class="sg-card" style="padding:20px;max-width:700px">
    <h2>Night shift</h2><div class="ug-side-label">Chapter work</div><span class="pkpi__sub">On track</span><p>Dana asked about the swap list for the night shift.</p>
    <small class="sample-small ug-av-sm" style="font-size:11.5px">Updated 5 minutes ago · Night shift · 3 replies</small>
    <div class="ug-seg"><button aria-selected="true">Ballots</button><button>Past votes</button></div>
    <button class="ug-btn ug-btn-dark" id="primary">Vote now</button>
    <button class="ug-btn ug-btn-dark" disabled>Unavailable</button>
    <button class="reports-pill" aria-pressed="true">Selected report</button>
  </section>
  <section class="mevents-hero" style="max-width:700px;margin-top:20px">Upcoming chapter events</section>
</main>`;
const documentFor = theme => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}
*,*::before,*::after{transition:none!important;animation:none!important}body{margin:0}.sg-app{box-sizing:border-box}.sg-card{box-sizing:border-box}.ug-seg{display:flex;flex-wrap:wrap}</style>${markup.replace('data-workspace-theme="union-ground"', `data-workspace-theme="${theme}"`)}</html>`;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

for (const mode of ["light", "dark"]) {
  it.each([390, 1440])(`keeps the heading spacing and the button, pill and banner colors at %i px (${mode} OS)`, async width => {
    const page = await browser.newPage({ viewport: { width, height: 1000 }, colorScheme: mode });
    try {
      await page.setContent(documentFor("union-ground"));
      await page.evaluate(async () => { await document.fonts.load('400 14px "Public Sans"'); await document.fonts.ready; });
      const actual = await page.evaluate(() => {
        const measure = selector => { const e = document.querySelector(selector), s = getComputedStyle(e); return { spacing: s.letterSpacing, size: parseFloat(s.fontSize), background: s.backgroundColor, image: s.backgroundImage, color: s.color }; };
        return { heading: measure("h1"), nested: measure("h1 span"), body: measure("p"), small: measure("small"),
          fills: ["#primary", '.ug-seg [aria-selected="true"]', '.reports-pill[aria-pressed="true"]', ".mevents-hero"].map(measure),
          wideLabel: measure(".ug-side-label"), status: measure(".pkpi__sub"), greenText: getComputedStyle(document.querySelector("main")).getPropertyValue("--sg-light-brand-text").trim(), overflow: document.documentElement.scrollWidth > innerWidth };
      });
      expect(parseFloat(actual.heading.spacing)).toBeCloseTo(-.02 * actual.heading.size, 3);
      expect(actual.nested.spacing).toBe(actual.heading.spacing);
      expect(actual.body.spacing).toBe("normal");
      expect(parseFloat(actual.small.spacing)).toBeCloseTo(-.01 * actual.small.size, 3);
      // Dark buttons and the chosen segment are ink; the pressed pill and the
      // events banner are the theme's green, each with readable text.
      const ink = "rgb(20, 32, 28)", green = "rgb(14, 64, 52)";
      expect(actual.fills.map((fill) => fill.background)).toEqual([ink, ink, green, green]);
      for (const fill of actual.fills) expect(fill.color).toMatch(/^rgb\((255, 255, 255|244, 242, 236)\)$/);
      expect(actual.greenText).toBe("#0e4034");
      expect.soft(parseFloat(actual.wideLabel.spacing)).toBeCloseTo(.09 * actual.wideLabel.size, 3);
      expect.soft(actual.status.color).toBe("rgb(14, 64, 52)");
      expect(actual.overflow).toBe(false);
      await page.locator("#primary").hover();
      expect(await page.locator("#primary").evaluate(e => getComputedStyle(e).backgroundColor)).toBe("rgb(38, 52, 47)");
      await page.locator("#primary").focus();
      expect(await page.locator("#primary").evaluate(e => getComputedStyle(e).outlineStyle)).not.toBe("none");
      if (process.env.FERN_OWNER_PROOF_DIR) {
        await mkdir(process.env.FERN_OWNER_PROOF_DIR, { recursive: true });
        await page.screenshot({ path: join(process.env.FERN_OWNER_PROOF_DIR, `${mode}-${width}.png`), fullPage: true });
        await writeFile(join(process.env.FERN_OWNER_PROOF_DIR, "fixture.html"), documentFor("union-ground"));
      }
    } finally { await page.close(); }
  });
}

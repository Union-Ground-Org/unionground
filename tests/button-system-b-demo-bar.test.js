import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "@playwright/test";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

async function cssFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map((entry) => entry.isDirectory()
    ? cssFiles(join(dir, entry.name)) : entry.name.endsWith(".css") ? [join(dir, entry.name)] : []))).flat();
}
const globals = ["sg-tokens.css", "styles.css", "coordinator-theme.css", "motion.css", "popups.css"].map((file) => resolve("src", file));
const sheets = [...globals, ...(await cssFiles(resolve("src"))).sort().filter((file) => !globals.includes(file))];
const css = (await Promise.all(sheets.map((file) => readFile(file, "utf8")))).join("\n").replace(/url\("\/assets\/[^"()]+\.woff2"\)/g, "none");
let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

// Fern keeps its palette/typeface, and the gold bar
// has a white Guide beside its single green role control, both 48px tall.
describe("the approved gold demo bar in each website look", () => {
  for (const theme of ["union-ground"]) {
    for (const width of [1440, 768, 320]) {
      for (const lang of ["en", "es"]) {
        it(`${theme}, ${lang}, ${width}px: roles, targets, keyboard focus and reflow`, async () => {
          const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
          try {
            await page.route("**/*", (route) => route.abort());
            const guide = lang === "es" ? "Guía" : "Guide", hat = lang === "es" ? "Coordinador de quejas" : "Grievance Coordinator";
            await page.setContent(`<!doctype html><html lang="${lang}"><body><div class="sg-app ${width === 768 ? "sg-app--tablet" : ""}" data-workspace-theme="${theme}" data-fern-layout=""><div class="demo-bar demo-bar--tablet"><button type="button" class="demo-bar__guide">${guide}</button><div class="demo-hat-selector"><button type="button" class="demo-hat-selector__trigger" aria-expanded="false">${hat}<span>⌄</span></button></div></div><button class="sg-button sg-button--primary" id="fern-type">Save</button></div></body></html>`);
            await page.addStyleTag({ content: css });
            const read = (selector) => page.locator(selector).evaluate((element) => {
              const s = getComputedStyle(element), box = element.getBoundingClientRect();
              return { background: s.backgroundColor, color: s.color, radius: s.borderTopLeftRadius, border: s.borderTopColor, style: s.borderTopStyle, font: s.fontFamily, height: box.height, width: box.width, outline: s.outlineStyle, outlineColor: s.outlineColor };
            });
            // At phone width the existing phone shell hides this desktop bar.
            // Functional reflow still requires the page to fit that width.
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            if (width === 320) {
              await expect(page.locator(".demo-bar").isVisible()).resolves.toBe(false);
              return;
            }
            const green = "rgb(14, 64, 52)";
            const white = "rgb(255, 255, 255)";
            const primary = await read(".demo-hat-selector__trigger"), secondary = await read(".demo-bar__guide");
            expect(primary).toMatchObject({ background: green, color: white, radius: "10px", border: green, style: "solid" });
            expect(secondary).toMatchObject({ background: white, color: green, radius: "10px", border: green, style: "solid" });
            for (const control of [primary, secondary]) { expect(control.height).toBeGreaterThanOrEqual(48); expect(control.width).toBeGreaterThanOrEqual(48); }
            expect((await read("#fern-type")).font).toContain("Public Sans");
            for (const selector of [".demo-bar__guide", ".demo-hat-selector__trigger"]) {
              const rest = await read(selector);
              await page.locator(selector).hover();
              expect((await read(selector)).background).not.toBe(rest.background);
              await page.mouse.down();
              expect((await read(selector)).radius).toBe("10px");
              await page.mouse.up();
              await page.mouse.move(0, 0);
              await page.keyboard.press("Tab");
              await page.locator(selector).focus();
              expect(await read(selector)).toMatchObject({ outline: "solid", outlineColor: green });
            }
          } finally { await page.close(); }
        }, 60_000);
      }
    }
  }
});

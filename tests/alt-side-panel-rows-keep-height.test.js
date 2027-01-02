import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "@playwright/test";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// Ledger 1563 (record #13528 area 10): in the alternate shell's side panel the
// Search and Command palette rows sit above a nav that scrolls on its own.
// When the nav overflowed, the two rows, as flex items, shrank to about 23px,
// under the 44px rail target floor (standards 2.4). They keep their height.
const globalSheets = ["sg-tokens.css", "styles.css", "coordinator-theme.css", "motion.css", "popups.css"];
async function cssFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map((entry) => entry.isDirectory()
    ? cssFiles(join(dir, entry.name)) : entry.name.endsWith(".css") ? [join(dir, entry.name)] : []))).flat();
}
const componentSheets = (await cssFiles(resolve("src"))).sort().filter((path) => !globalSheets.some((name) => path === resolve("src", name)));
const css = (await Promise.all([...globalSheets.map((name) => resolve("src", name)), ...componentSheets].map((path) => readFile(path, "utf8"))))
  .join("\n").replace(/url\("\/assets\/[^"()]+\.woff2"\)/g, "none");
const links = Array.from({ length: 40 }, (_, index) => `<a class="ug-side-link" href="#l${index}">Destination ${index + 1}</a>`).join("");

let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

describe("the alternate shell's side panel (ledger 1563)", () => {
  for (const theme of ["union-ground"]) {
    it(`keeps Search and Command palette at their drawn height when the nav overflows (${theme})`, async () => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 560 }, reducedMotion: "reduce" });
      try {
        await page.route("**/*", (route) => route.abort());
        await page.setContent(`<!doctype html><html><body><div class="sg-app ugalt" data-workspace-theme="${theme}" data-fern-layout=""><aside class="ug-side" id="ug-side"><div class="ug-side-head"><a class="ug-brand" href="/m">Union Ground</a></div><button class="ug-side-search" type="button" id="search"><span>Search</span></button><button class="ug-side-commands" type="button" id="commands"><span>Command palette</span></button><nav class="ug-side-nav" id="nav">${links}</nav><div class="ug-side-foot">Account</div></aside></div></body></html>`);
        await page.addStyleTag({ content: css });
        const sizes = await page.evaluate(() => Object.fromEntries(["search", "commands", "nav"].map((id) => {
          const element = document.getElementById(id);
          return [id, { height: element.getBoundingClientRect().height, overflows: element.scrollHeight > element.clientHeight }];
        })));
        expect(sizes.nav.overflows).toBe(true);
        for (const id of ["search", "commands"]) expect(sizes[id].height, id).toBeGreaterThanOrEqual(44);
      } finally { await page.close(); }
    }, 60_000);
  }
});

import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// #12849 (U05-86, U05-88, U05-91, U05-93): on Work > Report the Archived
// button stretched into a full-width grey band above the view tabs, and in
// Fern the four totals were outlined in the near-black line colour. The button
// is a chip at its own width, and the totals take the soft line every other
// Work card uses.
let browser;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = (await Promise.all(["sg-tokens.css", "styles.css", "fern-theme.css", "views/fernTaskWorkspace.css"]
  .map((path) => readFile(join(root, "src", path), "utf8")))).join("\n");
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

it.each(["fern", "union-ground"])("keeps the Archived chip and the report totals light (%s)", async (theme) => {
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
  await page.route("**/*", (route) => route.abort());
  try {
    await page.setContent(`<div class="sg-app" data-workspace-theme="${theme}"><div class="screen tasks-screen tasks-screen--desktop-work" style="width:900px">
      <button class="kan-pill tasks-archive-open" type="button">Archived</button>
      <section class="tasks-report"><div class="tasks-summary"><article class="tasks-summary__metric"><strong>175</strong><span>Finished</span></article></div></section>
    </div></div>`);
    await page.addStyleTag({ content: css });
    const result = await page.evaluate(() => {
      const chip = document.querySelector(".tasks-archive-open").getBoundingClientRect();
      const metric = document.querySelector(".tasks-summary__metric");
      const edge = getComputedStyle(metric).boxShadow.match(/rgba?\(([^)]+)\)[^,]*inset/);
      const probe = document.createElement("i");
      probe.style.color = "var(--kan-line-soft)";
      metric.append(probe);
      return { chipWidth: chip.width, edge: edge?.[1], soft: getComputedStyle(probe).color };
    });
    expect(result.chipWidth).toBeLessThan(200);
    expect(`rgb(${result.edge})`.replace(/\s/g, "")).toBe(result.soft.replace(/\s/g, ""));
  } finally { await page.close(); }
});

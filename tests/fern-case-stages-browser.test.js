import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// #13072 (U01-192): in a narrow Fern case card the five-stage strip dropped
// "Resolution" onto a second row under "Intake" and the card grew. The strip
// keeps one row; when it is narrow only the current stage keeps its label, and
// the other names are hidden the visually-hidden way, still in the text.
let browser;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = (await Promise.all(["sg-tokens.css", "styles.css", "views/fern-case-cards.css"]
  .map((path) => readFile(join(root, "src", path), "utf8")))).join("\n");
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

const strip = `<ol class="fern-case__stages" aria-label="Case stages">
  <li><span class="fern-case__stage-name">Intake</span></li><li><span class="fern-case__stage-name">Step 1</span></li><li><span class="fern-case__stage-name">Step 2</span></li><li class="fern-case__stage-current" aria-current="step">Step 3</li><li><span class="fern-case__stage-name">Resolution</span></li>
</ol>`;

it.each([[300, ["Step 3"]], [700, ["Intake", "Step 1", "Step 2", "Step 3", "Resolution"]]])("keeps five stages on one row in a %i px card", async (width, labels) => {
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
  await page.route("**/*", (route) => route.abort());
  try {
    await page.setContent(`<div class="sg-app" data-workspace-theme="union-ground"><section class="fern-cases"><article class="fern-case" style="width:${width}px">${strip}</article></section></div>`);
    await page.addStyleTag({ content: css });
    const result = await page.evaluate(() => {
      const items = [...document.querySelectorAll(".fern-case__stages > li")];
      return {
        rows: new Set(items.map((item) => Math.round(item.getBoundingClientRect().top))).size,
        shown: items.filter((item) => (item.querySelector(".fern-case__stage-name") ?? item).getBoundingClientRect().width > 1).map((item) => item.textContent),
        names: items.map((item) => item.textContent),
      };
    });
    expect(result.rows).toBe(1);
    expect(result.shown).toEqual(labels);
    expect(result.names).toEqual(["Intake", "Step 1", "Step 2", "Step 3", "Resolution"]);
  } finally { await page.close(); }
});

it("centers the only known milestone in both case strips", async () => {
  const page = await browser.newPage({ viewport: { width: 500, height: 480 } });
  await page.route("**/*", (route) => route.abort());
  try {
    await page.setContent(`<section class="fern-cases"><article class="fern-case"><ol class="fern-case__stages"><li class="fern-case__stage-current" aria-current="step">Step 3</li></ol></article></section>
      <div class="mcases-desk__strip mcases-desk__strip--center-current"><div class="mcases-desk__node" aria-current="step"><span class="mcases-desk__icon mcases-desk__icon--now"></span>Step 3</div></div>`);
    await page.addStyleTag({ content: css });
    const offset = await page.locator("[aria-current=step]").evaluateAll((nodes) => nodes.map((node) => {
      const outer = node.parentElement.getBoundingClientRect();
      const inner = node.getBoundingClientRect();
      return Math.abs((outer.left + outer.right) - (inner.left + inner.right)) / 2;
    }));
    expect(offset).toHaveLength(2);
    expect(Math.max(...offset)).toBeLessThan(1);
  } finally { await page.close(); }
});

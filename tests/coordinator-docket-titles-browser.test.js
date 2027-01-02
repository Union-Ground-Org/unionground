import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// #13072 (U10-10): the coordinator docket cut each item title to one line with
// an ellipsis ("Moved from days to evenings with three d…"). A title takes up
// to two lines now, and only a longer one is cut, at the end of its second.
let browser;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = (await Promise.all(["sg-tokens.css", "styles.css", "coordinator-theme.css", "views/fern-coordinator-tools.css"]
  .map((path) => readFile(join(root, "src", path), "utf8")))).join("\n");
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

it.each(["union-ground"])("shows a docket title on up to two lines (%s)", async (theme) => {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route("**/*", (route) => route.abort());
  try {
    const item = (title) => `<div class="gq-docket__content" style="width:204px"><strong>${title}</strong></div>`;
    await page.setContent(`<div class="sg-app" data-workspace-theme="${theme}"><div class="gq-screen"><div class="gq-docket">
      ${item("Moved from days to evenings with three days' notice")}
      ${item("Back pay owed")}
    </div></div></div>`);
    await page.addStyleTag({ content: css });
    const [long, short] = await page.evaluate(() => [...document.querySelectorAll(".gq-docket__content > strong")].map((node) => {
      const lineHeight = parseFloat(getComputedStyle(node).lineHeight);
      return { lines: Math.round(node.getBoundingClientRect().height / lineHeight), cutAcross: node.scrollWidth > node.clientWidth + 1, cutDown: node.scrollHeight > node.clientHeight + 1 };
    }));
    expect(long).toEqual({ lines: 2, cutAcross: false, cutDown: false });
    expect(short.lines).toBe(1);
  } finally { await page.close(); }
});

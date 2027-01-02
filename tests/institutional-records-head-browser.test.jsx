import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { render, screen } from "@testing-library/react";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { InstitutionalRecordsPanel } from "../src/features/institutionalRecords/InstitutionalRecordsPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// #12790 (U06-1): at the desk's content width the record's heading block
// squeezed the Refresh button until its label broke inside the word
// ("Refre / sh"): Fern's Organize hub lets text break anywhere, so the squeezed
// button's narrowest width was a few letters. The heading now takes the room
// and the button keeps one line.
let browser;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = (await Promise.all(["sg-tokens.css", "styles.css", "views/fern-product-hub.css"]
  .map((path) => readFile(join(root, "src", path), "utf8")))).join("\n");
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

const workspace = {
  canManage: true,
  canExport: true,
  records: [{
    id: "minutes-1",
    record_type: "minutes",
    lifecycle_status: "published",
    title: "October membership meeting",
    body: "Members approved the training calendar.",
    occurred_at: "2026-10-14T22:00:00.000Z",
    version: 1,
  }],
  contacts: [],
};

it("keeps the record's Refresh button on one line beside its heading", async () => {
  const client = {
    from: vi.fn(),
    rpc: vi.fn(async (name) => {
      if (name === "get_institutional_records_workspace") return { data: workspace, error: null };
      throw new Error(`Unexpected RPC: ${name}`);
    }),
  };
  const { container } = render(
    <LanguageProvider lang="en"><InstitutionalRecordsPanel timeZone="America/New_York" client={client} canStaff onNotice={vi.fn()} /></LanguageProvider>,
  );
  await screen.findByText("October membership meeting");
  const page = await browser.newPage({ viewport: { width: 1034, height: 900 } });
  try {
    await page.setContent(`<div class="sg-app" data-workspace-theme="union-ground"><main class="screen hub2" style="width:1034px">${container.innerHTML}</main></div>`);
    await page.addStyleTag({ content: css });
    const result = await page.evaluate(() => {
      const button = document.querySelector(".institutional-head > .institutional-refresh");
      // The label's own line boxes; the icon beside it is not text.
      const label = [...button.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      const range = document.createRange();
      range.selectNodeContents(label);
      const lines = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
      const head = document.querySelector(".institutional-head").getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return { text: button.textContent.trim(), lines, insideHead: box.right <= head.right + 0.5 };
    });
    expect(result.text).toBe("Refresh");
    expect(result.lines).toBe(1);
    expect(result.insideHead).toBe(true);
  } finally { await page.close(); }
});

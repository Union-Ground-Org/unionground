import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { render, screen } from "@testing-library/react";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { RemindersWithClock } from "./fixtures/personalReminderClock.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

// #13072 (U10-175, U10-179): on Workload > Reminders the date-time field kept
// its natural width and ran under the Repeat select, the three labels sat on
// different baselines, and the fields had none of the app's field styling.
let browser;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = (await Promise.all(["sg-tokens.css", "styles.css", "features/personalReminders/personalReminders.css"]
  .map((path) => readFile(join(root, "src", path), "utf8")))).join("\n");
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

it.each([[520, "en"], [760, "en"], [520, "es"]])("keeps the reminder fields apart, aligned and styled at %i px (%s)", async (width, lang) => {
  const client = { rpc: vi.fn(async () => ({ data: { items: [], nextCursor: null }, error: null })) };
  const { container } = render(<LanguageProvider lang={lang}><RemindersWithClock client={client} /></LanguageProvider>);
  await screen.findByText(t(lang, "personalReminders.empty"));
  const page = await browser.newPage({ viewport: { width: width + 40, height: 900 } });
  await page.route("**/*", (route) => route.abort());
  try {
    await page.setContent(`<div style="width:${width}px;padding:0 20px">${container.innerHTML}</div>`);
    await page.addStyleTag({ content: css });
    const result = await page.evaluate(() => {
      const fields = [...document.querySelectorAll(".prm__form > .prm__field:not(.prm__field--wide)")];
      const boxes = fields.map((field) => {
        const control = field.querySelector("input, select");
        return { label: field.querySelector("span").getBoundingClientRect(), control: control.getBoundingClientRect(), height: control.getBoundingClientRect().height };
      });
      const overlaps = boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) =>
        Math.min(a.control.right, b.control.right) > Math.max(a.control.left, b.control.left) + 0.5
        && Math.min(a.control.bottom, b.control.bottom) > Math.max(a.control.top, b.control.top) + 0.5)).length;
      const rows = new Map();
      for (const box of boxes) {
        const row = Math.round(box.control.top);
        rows.set(row, [...(rows.get(row) ?? []), Math.round(box.label.top)]);
      }
      const form = document.querySelector(".prm__form").getBoundingClientRect();
      return {
        fields: boxes.length, overlaps,
        labelsAlignedPerRow: [...rows.values()].every((tops) => new Set(tops).size === 1),
        minControlHeight: Math.min(...boxes.map((box) => box.height)),
        inside: boxes.every((box) => box.control.right <= form.right + 0.5 && box.control.left >= form.left - 0.5),
      };
    });
    expect(result).toEqual({ fields: 3, overlaps: 0, labelsAlignedPerRow: true, minControlHeight: expect.any(Number), inside: true });
    expect(result.minControlHeight).toBeGreaterThanOrEqual(44);
  } finally { await page.close(); }
});

import { chromium } from "@playwright/test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { t } from "../src/lib/i18n.js";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ArchivedFilesPanel } from "../src/components/ArchivedFilesPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// Tooling ledger 1538 (a), found on #13745: once a deletion has started,
// Restore is held and its reason (a .busy-reason span the shared BusyButton
// puts beside the button) sits inside the archived files row's action strip.
// The strip neither shrank nor wrapped, so the reason widened it and pushed
// Delete for good out of the row. Standards 3.4: at 320 CSS px nothing is cut
// off and there is no page-level horizontal scroll. jsdom draws no layout, so
// the panel is drawn in Chromium with the app's own stylesheets.

const css = ["sg-tokens.css", "styles.css", "components/busyControls.css"].map((name) => readFileSync(`src/${name}`, "utf8")).join("\n");
const FILE = { id: "00000000-0000-4000-8000-000000000a01", filename: "pay-stub-november.pdf", sizeBytes: 20480 };

let browser;
beforeAll(async () => { browser = await chromium.launch(); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });
afterEach(() => { cleanup(); });

// The row with its deletion started: Restore held, with its reason shown.
async function startedRowHtml(lang) {
  const pending = Object.assign(new Error("form-file-deletion-pending"), { code: "deletion-pending" });
  const view = render(<LanguageProvider lang={lang}>
    <ArchivedFilesPanel onLoad={vi.fn(async () => ({ files: [FILE], nextCursor: null }))} onRestore={vi.fn()}
      onDelete={vi.fn(async () => { throw pending; })} />
  </LanguageProvider>);
  fireEvent.click(screen.getByRole("button", { name: t(lang, "archivedFiles.show") }));
  fireEvent.click(await screen.findByRole("button", { name: t(lang, "archivedFiles.deleteNamed", { name: FILE.filename }) }));
  fireEvent.click(await screen.findByRole("button", { name: t(lang, "archivedFiles.deleteConfirm") }));
  await screen.findByText(t(lang, "archivedFiles.restoreAfterDeleteStarted"));
  return view.container.innerHTML;
}

async function measure(html, width) {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  try {
    await page.setContent(`<!doctype html><html><head><style>${css}</style></head>
      <body style="margin:0"><main class="sg-app" style="padding:16px">${html}</main></body></html>`);
    return await page.evaluate(() => {
      const overflow = [];
      for (const row of document.querySelectorAll(".case-files__list li")) {
        const edge = row.getBoundingClientRect().right;
        for (const part of row.querySelectorAll("button, .busy-reason")) {
          const right = part.getBoundingClientRect().right;
          if (right > edge + 0.5) overflow.push({ part: part.textContent.trim().slice(0, 24), by: Math.round(right - edge) });
        }
      }
      return { overflow, pageScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
  } finally {
    await page.close();
  }
}

describe("the archived files action strip at 320 CSS px (ledger 1538 a, standards 3.4)", () => {
  it.each(["en", "es"])("keeps Restore, its reason and Delete for good inside the row in %s", async (lang) => {
    const html = await startedRowHtml(lang);
    expect(html).toContain("busy-reason");
    for (const width of [320, 375, 520, 521, 768, 1024]) {
      const result = await measure(html, width);
      expect({ width, ...result }).toEqual({ width, overflow: [], pageScroll: 0 });
    }
  }, 60_000);

  it("lets the strip shrink and wrap, with the reason on its own row below the buttons", () => {
    expect(css).toContain(".archived-files .case-files__actions { flex: 0 1 auto; flex-wrap: wrap; min-width: 0; }");
    expect(css).toContain(".archived-files .case-files__actions > .busy-reason { flex: 1 0 100%; order: 1; }");
  });
});

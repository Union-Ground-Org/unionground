import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { PresidentInvitations } from "../src/components/PresidentInvitations.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

let browser;
const sheets = ["sg-tokens.css", "styles.css", "coordinator-theme.css", "fern-theme.css", "views/adminRows.css", "components/chip.css", "components/PresidentInvitations.css"];
const css = (await Promise.all(sheets.map((path) => readFile(resolve("src", path), "utf8")))).join("\n");
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });
afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

async function markup(lang) {
  window.history.replaceState({}, "", "/m/vp/invitations");
  const chapter = { id: "north", name: "North Clinic", timeZone: "America/Los_Angeles" };
  const common = { chapterId: chapter.id, fullName: "Tanisha Sousa", normalizedEmail: "tanisha.sousa.long-address@example.test" };
  const items = [
    { ...common, id: "new", replacesId: "old", status: "accepted", createdAt: "2026-06-10T20:00:00Z", acceptedAt: "2026-06-10T21:00:00Z" },
    { ...common, id: "old", status: "expired", createdAt: "2025-12-31T20:00:00Z" },
  ];
  const api = { sendingUnavailable: true, load: vi.fn().mockResolvedValue({ chapter, chapters: [chapter], items }) };
  const view = render(<LanguageProvider lang={lang}><WorkspacePages view="vp" hat="vp" location="/m/vp/invitations" navigate={vi.fn()} menu={false}><PresidentInvitations api={api} /></WorkspacePages></LanguageProvider>);
  await screen.findAllByText("Tanisha Sousa");
  return view.container.querySelector("#vp-invitations").outerHTML;
}

for (const theme of ["union-ground", "fern"]) {
  it.each(["en", "es"])(`keeps ${theme} history operable and readable at narrow and wide widths (%s)`, async (lang) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: lang === "es" ? "dark" : "light", reducedMotion: "reduce" });
    try {
      await page.route("**/*", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (/^\/assets\/[a-z-]+\.woff2$/.test(path)) await route.fulfill({ contentType: "font/woff2", body: await readFile(resolve("public", path.slice(1))) });
        else await route.abort();
      });
      await page.setContent(`<base href="https://fixture.invalid"><main class="sg-app" data-workspace-theme="${theme}" data-fern-layout style="padding:16px;background:var(--sg-light-card)">${await markup(lang)}</main>`);
      await page.addStyleTag({ content: css });
      await page.evaluate(() => document.fonts.ready);
      const details = page.locator("details");
      expect(await details.count()).toBe(1);
      const summary = details.locator("summary");
      const expired = details.locator('[data-status="expired"]');
      for (const width of [1440, 900, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.locator("main.sg-app").evaluate((node, tablet) => { node.classList.toggle("sg-app--tablet", tablet); }, width >= 768 && width <= 1023);
        await details.evaluate((node) => { node.open = false; });
        expect(await expired.isVisible()).toBe(false);
        expect(await page.locator(".xus-name").count()).toBe(1);
        const summaryBox = await summary.boundingBox();
        expect(summaryBox?.height, `${theme} ${lang} ${width}px summary height`).toBeGreaterThanOrEqual(48);
        expect(await summary.evaluate((node) => parseFloat(getComputedStyle(node).minHeight)), `${theme} ${lang} ${width}px summary min-height`).toBeGreaterThanOrEqual(48);
        await summary.focus();
        expect(await summary.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("solid");
        await summary.press("Enter");
        expect(await expired.isVisible()).toBe(true);
        expect(await details.innerText()).toMatch(/2025.*PST/);
        await summary.hover();
        const pairs = await page.locator(".vp-invitations__history summary, .vp-invitations__history .xus-meta, .vp-invitations__history .sg-chip").evaluateAll((nodes) => nodes.map((node) => {
          let surface = node;
          while (surface.parentElement && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement;
          return [getComputedStyle(node).color, getComputedStyle(surface).backgroundColor];
        }));
        const luminance = (color) => color.match(/[\d.]+/g).slice(0, 3).map(Number).map((n) => n / 255).map((n) => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4).reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
        for (const [ink, paper] of pairs) {
          const a = luminance(ink); const b = luminance(paper);
          expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), `${ink} on ${paper}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (process.env.PRESIDENT_HISTORY_PROOF_DIR) {
          await mkdir(process.env.PRESIDENT_HISTORY_PROOF_DIR, { recursive: true });
          await page.screenshot({ path: resolve(process.env.PRESIDENT_HISTORY_PROOF_DIR, `${theme}-${lang}-${width}.png`), fullPage: true });
        }
        await summary.press("Enter");
        expect(await expired.isVisible()).toBe(false);
      }
    } finally { await page.close(); }
  }, BROWSER_HOOK_TIMEOUT);
}

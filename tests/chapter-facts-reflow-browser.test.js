// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium } from "@playwright/test";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Tooling ledger 792: on a chapter's catalog page the Region tile broke
// "Massachusetts" in the middle (Massachus / etts) at 820 px in the tablet
// shell and at 1,024 px on desktop, because the facts grid kept three equal
// columns and its values could break anywhere. This mounts the production
// ChapterCatalogWorkspace with the app's stylesheet and checks every width
// from a phone to the full page: no value word is split across lines.
const fixtureSource = `
import React from "react";
import { createRoot } from "react-dom/client";
import { ChapterCatalogWorkspace } from "/src/components/ChapterRail.jsx";
import { LanguageProvider } from "/src/lib/LanguageContext.jsx";
import { loadLanguage } from "/src/lib/i18n.js";
import "/src/sg-tokens.css";
import "/src/styles.css";
const lang = new URLSearchParams(location.search).get("lang") || "en";
await loadLanguage(lang);
const chapter = {
  id: "chapter-ma", name: "Harborview Rehabilitation Coordination Services", category: "Massachusetts",
  memberCount: 1284, staffCount: 37,
  landing: { summary: "", activitySummary: { openCases: 12, upcomingEvents: 3, turnoutPercent: 64 }, activity: [], sharedResources: [] },
};
createRoot(document.getElementById("root")).render(
  React.createElement(LanguageProvider, { lang }, React.createElement("main", { className: "sg-app", id: "frame" },
    React.createElement(ChapterCatalogWorkspace, { chapter, onClose: () => {} }))),
);
`;

let server, browser, cacheDir, origin;
beforeAll(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "chapter-facts-reflow-"));
  const fixtureId = join(process.cwd(), "__chapter-facts-reflow-fixture.jsx");
  server = await createServer({
    configFile: false,
    root: process.cwd(),
    cacheDir,
    optimizeDeps: { include: ["react", "react-dom/client"] },
    server: { host: "127.0.0.1", port: 0, watch: null, hmr: false },
    plugins: [react(), {
      name: "chapter-facts-reflow-fixture",
      resolveId(id) { if (id === "/__chapter-facts-reflow-fixture.jsx") return fixtureId; },
      load(id) { if (id === fixtureId) return fixtureSource; },
      configureServer(vite) {
        vite.middlewares.use(async (request, response, next) => {
          if (request.url?.split("?")[0] !== "/__chapter-facts-reflow") return next();
          try {
            const html = await vite.transformIndexHtml("/__chapter-facts-reflow", '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__chapter-facts-reflow-fixture.jsx"></script></body></html>');
            response.setHeader("Content-Type", "text/html");
            response.end(html);
          } catch (error) { next(error); }
        });
      },
    }],
  });
  await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

it.each(["en", "es"])("never splits a chapter fact value across lines at any page width (%s)", async (lang) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.route("**/*", (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));
    await page.goto(`${origin}/__chapter-facts-reflow?lang=${lang}`);
    await page.locator(".preview-chapter-landing__facts dd").first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    const widths = [];
    for (let width = 280; width <= 1040; width += 20) widths.push(width);
    const report = await page.evaluate((list) => {
      const section = document.querySelector(".preview-chapter-landing");
      const out = [];
      for (const width of list) {
        section.style.width = `${width}px`;
        for (const dd of document.querySelectorAll(".preview-chapter-landing__facts dd")) {
          const range = document.createRange();
          range.selectNodeContents(dd);
          const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
          const tile = dd.parentElement;
          out.push({ width, value: dd.textContent, lines: lines.size, overflow: tile.scrollWidth > tile.clientWidth + 1 });
        }
      }
      return out;
    }, widths);
    const broken = report.filter((row) => row.lines !== 1 || row.overflow);
    expect(report.some((row) => row.value === "Massachusetts")).toBe(true);
    expect(broken).toEqual([]);
  } finally {
    await page.close();
  }
}, 120000);

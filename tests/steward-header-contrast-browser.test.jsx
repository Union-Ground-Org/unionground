// @vitest-environment node
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PlaneHeader } from "../src/components/PlaneHeader.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadLanguage, t } from "../src/lib/i18n.js";
import { STAFF_ROLE_NAVIGATION } from "../src/lib/staffNavigation.js";
import { FernLayoutContext, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

const css = ["sg-tokens.css", "styles.css", "fern-theme.css", "components/pageHeader.css",
  "components/fernStaffHome.css", "views/fern-steward-desk.css", "views/fern-steward-tools.css",
  "views/stewardDeskButtons.css"].map((file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")).join("\n");
const pages = STAFF_ROLE_NAVIGATION.steward.filter((page) => page.viewKey === "steward" && page.sectionId);
let browser;
beforeAll(async () => { await loadLanguage("es"); browser = await chromium.launch(); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

function markup(theme, page, lang) {
  return renderToStaticMarkup(<LanguageProvider lang={lang}><WorkspaceThemeContext.Provider value={theme}>
    <FernLayoutContext.Provider value><main className="sg-app sg-app--desktop" data-workspace-theme={theme} data-fern-layout="">
      <section className="screen cwk-screen cwk-screen--fern" data-fern-steward-tool={page.sectionId}>
        <PlaneHeader title={t(lang, page.labelKey)} chapterName={lang === "es" ? "Transporte y servicios" : "Transportation and facilities"} sub={lang === "es" ? "Trabajo del capítulo" : "Chapter work"}>
          <button className="cwk-btn" type="button">{lang === "es" ? "Tareas" : "Tasks"}</button>
        </PlaneHeader>
      </section>
    </main></FernLayoutContext.Provider>
  </WorkspaceThemeContext.Provider></LanguageProvider>);
}

function luminance(color) {
  return color.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => v / 255)
    .map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
}

function contrast(a, b) {
  const first = luminance(a), second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

// Ledger1678: exercise the real shared header, real route inventory and full
// competing sheets. Token-pair audits alone cannot detect a cascade that
// paints a light-surface foreground on a dark-surface background.
describe.each(["union-ground", "fern"])("Steward shared header contrast (%s)", (theme) => {
  it("keeps the overview header readable without a tool-hero modifier", async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(markup(theme, { labelKey: "nav.casework" }, "en"));
      await page.addStyleTag({ content: css });
      const pairs = await page.locator(".phead :is(.phead__title, .phead__eyebrow, .phead__sub)").evaluateAll((nodes) => nodes.map((node) => {
        let parent = node;
        while (parent && getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)") parent = parent.parentElement;
        return [getComputedStyle(node).color, parent ? getComputedStyle(parent).backgroundColor : "rgb(255, 255, 255)"];
      }));
      for (const pair of pairs) expect(contrast(...pair)).toBeGreaterThanOrEqual(4.5);
    } finally { await page.close(); }
  });

  it.each(pages)("keeps title, chapter, purpose and keyboard focus readable on $path", async (route) => {
    const page = await browser.newPage({ reducedMotion: "reduce", colorScheme: "dark" });
    try {
      for (const lang of ["en", "es"]) for (const width of [1440, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.setContent(`<!doctype html><html><body>${markup(theme, route, lang)}</body></html>`);
        await page.addStyleTag({ content: css });
        await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important; }" });
        const header = page.locator(".phead");
        const background = await header.evaluate((node) => getComputedStyle(node).backgroundColor);
        for (const selector of [".phead__title", ".phead__eyebrow", ".phead__sub"]) {
          const ink = await header.locator(selector).evaluate((node) => getComputedStyle(node).color);
          expect(contrast(ink, background), `${theme}/${route.path}/${lang}/${width}/${selector}: ${ink} on ${background}`).toBeGreaterThanOrEqual(4.5);
        }
        const action = header.getByRole("button");
        await page.keyboard.press("Tab");
        expect(await action.evaluate((node) => node.matches(":focus-visible"))).toBe(true);
        const focus = await action.evaluate((node) => getComputedStyle(node).outlineColor);
        expect(contrast(focus, background), `${route.path} focus on header`).toBeGreaterThanOrEqual(3);
        for (const state of ["rest", "hover", "active"]) {
          if (state === "hover") await action.hover();
          if (state === "active") await page.mouse.down();
          const pair = await action.evaluate((node) => {
            const style = getComputedStyle(node);
            return [style.color, style.backgroundColor];
          });
          expect(contrast(...pair), `${route.path} action ${state}`).toBeGreaterThanOrEqual(4.5);
          if (state === "active") await page.mouse.up();
        }
      }
    } finally { await page.close(); }
  });
});

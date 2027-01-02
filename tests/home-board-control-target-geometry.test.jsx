import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { HomeBoard } from "../src/features/memberHome/HomeBoard.jsx";
import { useHomeLayout } from "../src/features/memberHome/useHomeLayout.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { browserMarkup } from "./helpers/browserMarkup.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// Ledger 1740:
// Home's Move and Options are 48px in the one-column row above each
// card and keep 44px in the desktop corner over it. The real board renders in
// jsdom, then its markup is measured in headless Chromium under the site's
// stylesheets, with every request refused.
const css = (await Promise.all([
  "sg-tokens.css", "styles.css", "coordinator-theme.css", "motion.css", "popups.css", "fern-theme.css",
  "features/memberHome/homeBoardGrid.css", "features/memberHome/homeBoard.css",
].map(path => readFile(resolve("src", path), "utf8")))).join("\n");

let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });
afterEach(() => cleanup());

const CARDS = [
  { key: "overview", size: "wide", node: <section aria-label="Overview card">Fictional Tamarack overview</section> },
  { key: "tasks", node: <section aria-label="Tasks card">Fictional Tamarack tasks</section> },
];
const api = () => ({
  open: vi.fn(async () => ({ order: null, customized: false, offerSimpleForm: false })),
  save: vi.fn(async (order) => ({ order, customized: true, offerSimpleForm: false })),
  reset: vi.fn(async () => ({ order: null, customized: false, offerSimpleForm: false })),
});
function Board() {
  const layout = useHomeLayout(api());
  return <HomeBoard cards={CARDS} defaultOrder={["overview", "tasks"]} layout={layout} />;
}

// Member Home wraps its board in `.home` (`.home--desktop` on a rail shell);
// a staff Home's board sits in its desk overview with no such wrapper.
async function boardPage({ lang, shell = "", width, staff = false }) {
  const desktop = shell !== "";
  const board = staff ? <div className="screen" data-fern-staff-home="admin"><Board /></div>
    : <div className={`screen screen--today home${desktop ? " home--desktop" : ""}`}><Board /></div>;
  const view = render(<LanguageProvider lang={lang}><div className={`sg-app${shell}`}>{board}</div></LanguageProvider>);
  await screen.findAllByRole("button", { name: lang === "es" ? /^Opciones/ : /^Options for/ });
  const markup = browserMarkup(view.container);
  view.unmount();
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  try {
    await page.route("**/*", route => route.abort());
    await page.setContent(markup);
    await page.addStyleTag({ content: css });
    return page;
  } catch (error) {
    await page.close();
    throw error;
  }
}

const measure = page => page.evaluate(() => {
  const box = node => node.getBoundingClientRect();
  const controls = [...document.querySelectorAll(".home-board__controls")];
  return {
    targets: controls.flatMap(row => [...row.querySelectorAll(".home-board__handle, .home-board__options")])
      .map(node => ({ width: box(node).width, height: box(node).height })),
    // In one column the row sits above its card and covers none of it.
    overlaps: controls.filter((row) => {
      const card = row.parentElement.querySelector(":scope > :not(.home-board__controls)");
      return card && box(row).bottom > box(card).top + 0.5;
    }).length,
    pageScrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
});

describe("Home card Move and Options targets", () => {
  for (const lang of ["en", "es"]) {
    it.each([320, 640])(`are 48 by 48 in one column, above the card (${lang}, %i CSS px)`, async (width) => {
      const page = await boardPage({ lang, width });
      try {
        const result = await measure(page);
        expect(result.targets).toHaveLength(4);
        for (const target of result.targets) expect(target).toEqual({ width: 48, height: 48 });
        expect(result.overlaps).toBe(0);
        expect(result.pageScrollsSideways).toBe(false);
      } finally { await page.close(); }
    });

    it(`keep 44 by 44 in the desktop corner (${lang})`, async () => {
      const page = await boardPage({ lang, shell: " sg-app--desktop", width: 1280 });
      try {
        const result = await measure(page);
        expect(result.targets).toHaveLength(4);
        for (const target of result.targets) expect(target).toEqual({ width: 44, height: 44 });
        expect(result.pageScrollsSideways).toBe(false);
      } finally { await page.close(); }
    });

    it.each([
      ["no rail", "", 320, 48, "static"],
      ["the tablet rail", " sg-app--tablet", 900, 44, "absolute"],
      ["the desktop rail", " sg-app--desktop", 1280, 44, "absolute"],
    ])(`are sized for a staff Home with %s at %i CSS px: %i by the same (${lang})`, async (_, shell, width, size, position) => {
      const page = await boardPage({ lang, shell, width, staff: true });
      try {
        const result = await measure(page);
        expect(result.targets).toHaveLength(4);
        for (const target of result.targets) expect(target).toEqual({ width: size, height: size });
        // With no rail the controls take member Home's row above the card;
        // on a rail shell they stay in the corner.
        expect(await page.evaluate(() => [...new Set([...document.querySelectorAll(".home-board__controls")]
          .map(row => getComputedStyle(row).position))])).toEqual([position]);
        if (position === "static") expect(result.overlaps).toBe(0);
        expect(result.pageScrollsSideways).toBe(false);
      } finally { await page.close(); }
    });
  }
});

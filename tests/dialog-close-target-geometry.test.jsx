import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { render } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Dialog } from "../src/components/Dialog.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { browserMarkup } from "./helpers/browserMarkup.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// Ledger 1768: the shared Dialog's Close button is a touch target, so it meets
// standards 2.4's 48px floor (the 44px floor is for the desktop rail only) in
// every shell that restyles it: classic, Fern and the alternate shell, and
// inside the two dialogs that used to patch it locally (Fern appointments and
// the conversation item sheet). The site's own stylesheets, in the app's
// import order, run in headless Chromium with every request refused.
const css = (await Promise.all([
  "sg-tokens.css", "styles.css", "coordinator-theme.css", "motion.css", "popups.css", "fern-theme.css",
  "components/Dialog.css", "alt/styles/design.css", "alt/styles/legacy-adapter.css",
  "views/fern-appointments.css", "features/conversationItems/conversationItems.css",
].map(path => readFile(resolve("src", path), "utf8")))).join("\n");

let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

const SHELLS = {
  classic: { className: "sg-app sg-app--desktop" },
  fern: { className: "sg-app sg-app--desktop", "data-workspace-theme": "union-ground", "data-fern-layout": "" },
  alternate: { className: "ugalt ug-has-tabbar sg-app", "data-shell": "alt" },
};
const TITLES = { en: "Catch up on unread messages", es: "Ponerse al día con los mensajes sin leer" };

async function dialogPage({ shell, lang, width, height = 800, wrap = (node) => node, size, closePending, reducedMotion = "reduce", title = TITLES[lang], body = <p>Fictional Tamarack body text.</p> }) {
  const view = render(<LanguageProvider lang={lang}><div {...SHELLS[shell]}>{wrap(
    <Dialog eyebrow="Messages" title={title} onClose={vi.fn()} size={size} closePending={closePending}>{body}</Dialog>,
  )}</div></LanguageProvider>);
  const markup = browserMarkup(view.container);
  view.unmount();
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion });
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

async function closeGeometry(page, lang) {
  const close = page.getByRole("button", { name: lang === "es" ? "Cerrar" : "Close" });
  expect(await close.count()).toBe(1);
  return close.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const surface = node.closest(".app-dialog").getBoundingClientRect();
    return {
      width: box.width, height: box.height,
      insideSurface: box.left >= surface.left && box.right <= surface.right,
      pageScrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
}

describe("shared Dialog Close target", () => {
  it.each([
    ["classic", "reduce", false],
    ["alternate", "reduce", false],
    ["fern", "reduce", false],
    ["classic", "reduce", true],
    ["classic", "no-preference", false],
  ])("uses distinct static Close fills only when enabled with reduced motion (%s, %s, pending %s)", async (shell, reducedMotion, closePending) => {
    const page = await dialogPage({ shell, lang: "en", width: 1280, size: "wide", reducedMotion, closePending });
    try {
      // The copied markup has no React frame to finish opening and enable pointer events.
      await page.locator(".sg-detail-layer").evaluate(node => { node.dataset.state = "open"; });
      const close = page.getByRole("button", { name: "Close", exact: true });
      const paint = () => close.evaluate(async (node) => {
        const animations = node.getAnimations();
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
          await Promise.all(animations.map(animation => animation.finished));
        }
        const { backgroundColor, filter, transform } = getComputedStyle(node);
        return { backgroundColor, filter, transform, animations: animations.length };
      });
      const rest = await paint();
      await close.hover();
      const hover = await paint();
      await page.mouse.down();
      const held = await paint();
      await page.mouse.up();

      const states = [rest, hover, held];
      if (reducedMotion === "reduce") {
        for (const state of states) expect(state).toMatchObject({ filter: "none", transform: "none", animations: 0 });
      }
      const fills = new Set(states.map(state => state.backgroundColor));
      expect(fills.size).toBe(reducedMotion === "reduce" && !closePending ? 3 : 1);
    } finally { await page.close(); }
  });

  for (const shell of Object.keys(SHELLS)) {
    for (const lang of ["en", "es"]) {
      it.each([1280, 320])(`is at least 48 by 48 CSS px in the ${shell} shell (${lang}) at %i CSS px`, async (width) => {
        const page = await dialogPage({ shell, lang, width });
        try {
          const geometry = await closeGeometry(page, lang);
          expect(geometry.width).toBeGreaterThanOrEqual(48);
          expect(geometry.height).toBeGreaterThanOrEqual(48);
          expect(geometry.insideSurface).toBe(true);
          expect(geometry.pageScrollsSideways).toBe(false);
        } finally { await page.close(); }
      });
    }
  }

  it.each([
    ["Fern appointments", "fern", (node) => <div className="mappt">{node}</div>, null],
    ["the conversation item sheet", "classic", (node) => node, "conversation-item-sheet"],
  ])("keeps 48 by 48 in %s, which no longer patch it locally", async (_, shell, wrap, bodyClass) => {
    const page = await dialogPage({ shell, lang: "en", width: 1280, wrap });
    try {
      if (bodyClass) await page.evaluate((name) => { document.querySelector(".app-dialog__body > p").className = name; }, bodyClass);
      const geometry = await closeGeometry(page, "en");
      expect(geometry).toMatchObject({ width: 48, height: 48, insideSurface: true });
    } finally { await page.close(); }
  });

  it("is 48 by 48 on the detail surface too", async () => {
    const page = await dialogPage({ shell: "classic", lang: "en", width: 1280, size: "detail" });
    try {
      expect(await closeGeometry(page, "en")).toMatchObject({ width: 48, height: 48, insideSurface: true });
    } finally { await page.close(); }
  });
});

// #15832: the body used to be as tall as a one-line title leaves room for, so
// under a longer title its end, with the button that confirms, lay outside the
// dialog, cut off and out of reach of scrolling.
describe("a dialog with a long title", () => {
  const title = "Give Fictional Maximiliana Montserrat-Oyarzábal de la Vega the Grievance coordinator role?";
  const body = <>{Array.from({ length: 6 }, (_, index) => <p key={index}>Fictional Tamarack body text that takes two lines.</p>)}<button type="button">Give access</button></>;
  it.each([["classic", 320, 640], ["fern", 320, 640], ["alternate", 320, 480], ["classic", 1280, 480]])("keeps its last button in reach in the %s shell at %i by %i", async (shell, width, height) => {
    const page = await dialogPage({ shell, lang: "en", width, height, title, body });
    try {
      const seen = await page.evaluate(() => {
        const surface = document.querySelector(".app-dialog"), scroller = surface.querySelector(".app-dialog__body");
        // Only the body scrolls for a person; what the dialog itself cuts off is lost.
        scroller.scrollTop = scroller.scrollHeight;
        return { header: surface.querySelector("header").offsetHeight, cut: surface.scrollHeight - surface.clientHeight,
          surface: surface.getBoundingClientRect().bottom, last: scroller.querySelector("button").getBoundingClientRect().bottom };
      });
      expect(seen.header).toBeGreaterThan(81);
      expect(seen.cut).toBe(0);
      expect(seen.last).toBeLessThanOrEqual(seen.surface);
      expect(seen.surface).toBeLessThanOrEqual(height);
    } finally { await page.close(); }
  });
});

// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium } from "@playwright/test";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { readFile } from "node:fs/promises";

// REQ-UG-SITEWIDE-NEUROMAP-PAPER-VISUAL-LANGUAGE-20261104
// retires the Step 2 rule this file used to prove ("the
// public landing and the sign-in screens keep today's token values ... a dark
// system setting cannot reach a public page"). Every page now reads the
// Neuromap sample's paper. The landing, sign-in and public document pages wrap
// themselves in the identity scope (src/components/IdentityThemeScope.jsx),
// which renders `union-ground` only since November 5,
// 2026 (REQ-UG-DISABLE-DARK-MODE-WEB-AND-MOBILE-20261105); its dormant dark
// form is deleted. The look is chosen by that attribute,
// never by a CSS media query, so the same markup measures the same under
// either system setting; tests/identity-theme-scope.test.jsx pins the light
// choice.
let browser;
const css = (await Promise.all(["sg-tokens.css", "styles.css", "lifecycle.css"]
  .map((path) => readFile(new URL(`../src/${path}`, import.meta.url), "utf8")))).join("\n");
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

const publicRoots = (theme) => `
  <div class="sg-app sg-app--public" data-workspace-theme="${theme}" data-probe="${theme}">
    <main class="auth-screen"><section class="auth-card"><h1>Sign in</h1></section></main>
    <div class="public-site"><header class="public-header"><h1>Union Ground</h1></header></div>
  </div>`;

async function measure(colorScheme, fixture) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme });
  try {
    await page.setContent(`<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${fixture}</body></html>`);
    await page.addStyleTag({ content: css });
    return await page.evaluate(() => {
      const read = (node) => {
        const style = getComputedStyle(node);
        return {
          primary: style.getPropertyValue("--primary").trim(),
          muted: style.getPropertyValue("--muted").trim(),
          background: style.backgroundColor,
          color: style.color,
          colorScheme: style.colorScheme,
        };
      };
      const within = (probe, selector) => read(document.querySelector(`[data-probe="${probe}"] ${selector}`));
      const html = getComputedStyle(document.documentElement);
      return {
        root: read(document.body),
        html: { background: html.backgroundColor, colorScheme: html.colorScheme },
        light: document.querySelector('[data-probe="union-ground"]')
          ? { signIn: within("union-ground", ".auth-screen"), landing: within("union-ground", ".public-site") } : null,
      };
    });
  } finally {
    await page.close();
  }
}

const PAPER = "rgb(244, 242, 236)"; // the sample's --page, #f4f2ec

it("paints the Neuromap paper on the root and on the light public roots", async () => {
  const { root, light, html } = await measure("light", publicRoots("union-ground"));
  expect(root).toMatchObject({ primary: "#0e4034", muted: "#ebe7dc", background: PAPER });
  expect(html.background).toBe(PAPER);
  expect(light.signIn).toMatchObject({ primary: "#0e4034", background: PAPER, colorScheme: "light" });
  // The theme guide's ink #14201c, not the forest stage colour #0d241e (record
  // UX-UG-PUBLIC-PAGES-AND-MARK-TAKE-THEME-GUIDE-VALUES-20261113).
  expect(light.landing).toMatchObject({ background: PAPER, color: "rgb(20, 32, 28)", colorScheme: "light" });
}, 30000);

it("lets the rendered attribute, not the media query, choose the look", async () => {
  const underLight = await measure("light", publicRoots("union-ground"));
  const underDark = await measure("dark", publicRoots("union-ground"));
  expect(underDark.light).toEqual(underLight.light);
  expect(underDark.html).toEqual(underLight.html);
}, 30000);


// #13303 (record #12798): at 1440px and up the contents list sits against the
// card, not at the site's left edge, and stays inside the site's page width.
it.each(["light", "pine"])("centers the wide document card while the contents sit against it inside the site edge in %s", async (look) => {
  const publicCss = (await Promise.all(["publicDocumentShell.css", "siteChrome.css"].map((name) =>
    readFile(new URL(`../src/components/${name}`, import.meta.url), "utf8")
  ))).join("\n");
  const page = await browser.newPage();
  try {
    await page.setContent(`<!doctype html><html lang="en" data-site-look="${look}"><body>
      <div class="sg-app sg-app--public" data-workspace-theme="union-ground">
        <div class="public-document-shell site-page">
          <header><div class="site-wrap">Union Ground</div></header>
          <div class="public-document-layout">
            <aside class="public-document-index"><nav aria-label="On this page"><a href="#help">Help</a></nav></aside>
            <main class="legal-page"><h1>About</h1><section id="help"><h2>Help</h2></section></main>
          </div>
        </div>
      </div>
    </body></html>`);
    await page.addStyleTag({ content: css + "\n" + publicCss });
    for (const width of [1440, 1680]) {
      await page.setViewportSize({ width, height: 920 });
      const geometry = await page.evaluate(() => {
        const header = document.querySelector(".site-wrap").getBoundingClientRect();
        const index = document.querySelector(".public-document-index").getBoundingClientRect();
        const card = document.querySelector(".legal-page").getBoundingClientRect();
        const columnGap = parseFloat(getComputedStyle(document.querySelector(".public-document-layout")).columnGap);
        return {
          cardCenter: (card.left + card.right) / 2, cardWidth: card.width,
          indexLeft: index.left, indexRight: index.right, indexWidth: index.width, cardLeft: card.left,
          headerLeft: header.left, columnGap, scrollWidth: document.documentElement.scrollWidth,
        };
      });
      expect(Math.abs(geometry.cardCenter - width / 2)).toBeLessThan(2);
      expect(geometry.cardWidth).toBeLessThanOrEqual(760);
      expect(geometry.indexLeft).toBeGreaterThanOrEqual(geometry.headerLeft - 0.5);
      expect(geometry.indexWidth).toBeLessThanOrEqual(220);
      expect(geometry.cardLeft - geometry.indexRight).toBeCloseTo(geometry.columnGap, 0);
      expect(geometry.scrollWidth).toBe(width);
    }
  } finally {
    await page.close();
  }
}, 30000);

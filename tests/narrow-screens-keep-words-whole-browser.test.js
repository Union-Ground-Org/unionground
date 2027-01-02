// @vitest-environment node
// The walk of December 23, 2026: at a phone's and a tablet's width the website
// broke words between letters ("Votacion/es", "Announcement/s", "1.50/6"), cut
// words off, and stacked an event's words one per line. Only a real browser
// lays text out, so this opens the pages on the fixture demo and reads where
// each word sits.
//
// The merge queue runs this file when a change touches a file it names. It
// starts the site through a script, so it names what it guards here:
// src/styles.css, src/fern-theme.css, src/lib/loneLastCard.js,
// src/views/legalTables.css, src/views/eventsRowActions.css,
// src/views/aboutPage.css, src/views/contactPage.css,
// src/views/publicFormControls.css, src/components/siteChrome.css,
// src/views/adminRows.css, src/views/fern-rights.css,
// src/views/fern-voting.css, src/views/voting-past.css,
// src/views/message-panes.css,
// src/components/workspacePages.css, src/components/routedTabs.css and
// src/components/followUs.css.
import { chromium } from "@playwright/test";
import { createServer } from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { runDevPreview } from "../scripts/dev-preview.mjs";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

const timeout = runnerTimeout(60000);
let browser, preview, base;

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

beforeAll(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  // The fixture demo exactly as `npm run dev:preview` starts it, with none of
  // this process's own variables, so no key or test flag reaches it.
  preview = runDevPreview({
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
    forwardedArgs: ["--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    stdio: "ignore",
  });
  browser = await chromium.launch({ headless: true });
  await vi.waitUntil(() => fetch(base).then((answer) => answer.ok, () => false), { timeout, interval: 250 });
}, BROWSER_HOOK_TIMEOUT);

afterAll(async () => {
  await browser?.close();
  preview?.kill();
});

// Runs inside the page (page.evaluate): reads where each shown word is laid
// out. `brokenWords` are words split over two lines without a hyphen or a
// space, `cutOff` is text outside the screen or outside a box that hides what
// passes its edge, and `stacked` is a sentence squeezed into a column so
// narrow that it runs one or two words to a line.
function readNarrowFaults({ ignore = "" } = {}) {
  const faults = { brokenWords: [], cutOff: [], stacked: [], pageScrollsSideways: document.documentElement.scrollWidth > innerWidth };
  const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) {
    const node = words.currentNode;
    const element = node.parentElement;
    const text = node.textContent;
    if (!text.trim() || !element || element.closest("script, style, option, .sr-only, .visually-hidden")) continue;
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) continue;
    if (element.closest("details:not([open])") && !element.closest("summary")) continue;
    let left = 0;
    let right = innerWidth;
    let hidden = false;
    let scrolls = false;
    for (let box = element; box && box !== document.body; box = box.parentElement) {
      const style = getComputedStyle(box);
      const area = box.getBoundingClientRect();
      if (style.opacity === "0" || style.clipPath === "inset(50%)" || (area.width <= 2 && area.height <= 2 && style.overflow !== "visible")) hidden = true;
      if (/auto|scroll/.test(style.overflowX)) scrolls = true;
      if (!scrolls && /hidden|clip/.test(style.overflowX) && style.textOverflow !== "ellipsis") {
        left = Math.max(left, area.left);
        right = Math.min(right, area.right);
      }
    }
    if (hidden) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const lines = [...range.getClientRects()].filter((line) => line.width > 1 && line.height > 1);
    if (!lines.length) continue;
    const label = text.trim().slice(0, 60);
    if (!scrolls && getComputedStyle(element).textOverflow !== "ellipsis"
        && lines.some((line) => line.right > right + 3 || line.left < left - 3)) faults.cutOff.push(label);
    if (lines.length >= 6 && element.getBoundingClientRect().width < 80 && label.length > 40) faults.stacked.push(label);
    if (lines.length > 1 && !(ignore && element.closest(ignore))) {
      for (const word of text.matchAll(/[\p{L}\p{N}]{3,}/gu)) {
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const parts = [...range.getClientRects()].filter((part) => part.width > 0.5);
        if (parts.length > 1 && Math.abs(parts[0].top - parts.at(-1).top) > 4) { faults.brokenWords.push(`${word[0]} (${label})`); break; }
      }
    }
  }
  return faults;
}

async function openPage(lang) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block" });
  context.setDefaultTimeout(timeout);
  await context.addInitScript((language) => {
    localStorage.setItem("unionground-lang", language);
    localStorage.setItem("sg:demo:desktop-hat-intro-seen:v1", "true");
  }, lang);
  await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort("blockedbyclient")));
  return context.newPage();
}

// [path, viewport width, the words that show the page has loaded, the width
// it is narrowed from when that is not a desktop's]
const DESKS = {
  Trabajador: [
    ["/m/events", 900, ".mevents-row__meta"],
    ["/m/events", 320, ".mevents-row__meta"],
    ["/m/settings/shortcuts", 320, ".morehub-row__label"],
    ["/m/organize/governance", 320, ".hub2-panel-head__sub"],
    ["/m/voting", 320, ".fern-ballot__quorum-copy"],
    ["/m/voting", 1024, ".voting-scope-row"],
    ["/m/rights", 320, ".fern-rights__header h1"],
  ],
  Comité: [
    ["/m/steward/broadcasts", 320, ".cwk-row__main"],
    ["/m/steward/workload", 320, ".cwk-workload__trends", 768],
    ["/m/tasks", 320, ".kan-ws-head__name"],
    ["/m/tasks/timeline", 1280, ".kan-timeline__day"],
    ["/m/campaigns/studio/surveys", 768, ".voice-demo-survey-list dt"],
  ],
  "Administrador/a": [
    ["/m/admin/configuration", 900, ".xus-config-row"],
    ["/m/admin/automations/definition", 320, "#admin-automation-control a"],
  ],
};

it.each(Object.entries(DESKS))("keeps every word whole and in view on a narrow screen (%s)", async (role, stops) => {
  const page = await openPage("es");
  try {
    // Not a committee page: a worker who opens one of those finds the role menu
    // already open, and a click would close it. Not Home, which has a welcome.
    await page.goto(`${base}/m/events?demo=1`);
    await page.getByRole("button", { name: /^Cambiar de rol, actual/ }).click();
    await page.getByRole("menuitemradio", { name: role, exact: true }).click();
    await page.getByRole("button", { name: `Cambiar de rol, actual: ${role}` }).waitFor();
    for (const [path, width, ready, from = 1280] of stops) {
      await page.setViewportSize({ width: from, height: 900 });
      await page.evaluate((to) => {
        history.pushState({}, "", `${to}?demo=1`);
        dispatchEvent(new PopStateEvent("popstate", { state: {} }));
      }, path);
      // Once in 14 rounds the page never came (#15800); say what stood there instead.
      await page.locator(ready).first().waitFor().catch(async (error) => {
        const shown = await page.evaluate(() => (document.querySelector("main") ?? document.body).innerText.slice(0, 600));
        throw new Error(`${path} at ${width}px: ${page.url()} shows "${shown}"`, { cause: error });
      });
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(() => page.evaluate(readNarrowFaults), { timeout: runnerTimeout(5000), message: `${path} at ${width}px` })
        .toEqual({ brokenWords: [], cutOff: [], stacked: [], pageScrollsSideways: false });
    }
  } finally { await page.context().close(); }
}, timeout * 3);

// #15794: on a phone a conversation opens in a dialog, outside the message
// panes, and there the Actions button under one's own message was white on white.
it("shows the words of Actions under one's own message in the phone's conversation", async () => {
  const page = await openPage("en");
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/m/messages?demo=1`);
    await page.locator(".inbox-row", { hasText: "Kwame Kowalski" }).first().click();
    const actions = page.locator(".app-dialog .inbox-msg--out .connected-actions__trigger").first();
    await actions.waitFor();
    const paint = await actions.evaluate((button) => {
      const { color, backgroundColor } = getComputedStyle(button);
      const message = getComputedStyle(button.closest(".inbox-msg")).backgroundColor;
      return { color, backgroundColor, message };
    });
    expect(paint.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(paint.message).not.toBe(paint.color);
  } finally { await page.context().close(); }
}, timeout * 2);

it.each([
  ["/telemetry", 1280, "code.legal-table__key"],
  ["/subprocessors", 900, ".legal-table tbody th"],
  ["/subprocessors", 768, ".legal-table tbody th"],
  ["/subprocessors", 1024, ".legal-table tbody th"],
  ["/telemetry", 768, "code.legal-table__key"],
  ["/telemetry", 1024, "code.legal-table__key"],
  ["/about", 768, ".company-page__identity dd"],
  ["/legal/changelog", 320, ".legal-page p"],
])("keeps the words of the public page %s whole and in view at %i px", async (path, width, ready) => {
  const page = await openPage("en");
  try {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${base}${path}`);
    await page.locator(ready).first().waitFor();
    // A storage key or an address may break where it has no space; a word may not.
    await expect.poll(() => page.evaluate(readNarrowFaults, { ignore: "code, a, p" }), { timeout: runnerTimeout(5000) })
      .toEqual({ brokenWords: [], cutOff: [], stacked: [], pageScrollsSideways: false });
  } finally { await page.context().close(); }
}, timeout * 2);

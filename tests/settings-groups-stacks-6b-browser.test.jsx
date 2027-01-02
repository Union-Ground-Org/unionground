// Standards 4.1 Settings: member Settings' groups sit in two stacks, Account &
// security above Personal preferences, and Messages & notifications above
// Connected services. The page order is that reading order, so opening a
// group moves nothing in the other stack, and at a narrow width or at 200%
// text they are one column in the same order, with the keyboard in that order.
import { renderToStaticMarkup } from "react-dom/server";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspaceOverview, WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

const ORDER = ["Account & security", "Personal preferences", "Messages & notifications", "Connected services"];
const SHEETS = ["sg-tokens.css", "styles.css", "components/workspacePages.css", "views/fern-settings.css"];

function overviewMarkup() {
  window.history.replaceState({}, "", "/m/settings");
  return renderToStaticMarkup(<LanguageProvider lang="en">
    <WorkspacePages view="settings" location={window.location.href} navigate={vi.fn()}><WorkspaceOverview /></WorkspacePages>
  </LanguageProvider>);
}

let browser;
let css;
beforeAll(async () => {
  css = (await Promise.all(SHEETS.map((path) => readFile(resolve("src", path), "utf8")))).join("\n");
  browser = await chromium.launch({ headless: true });
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

async function open(width, { rootFontSize = null } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.route("**/*", (route) => route.abort());
  await page.setContent(`<div class="sg-app sg-app--desktop" data-fern-layout="" data-workspace-theme="union-ground"><main class="app-column"><div class="screen morehub fern-settings">${overviewMarkup()}</div></main></div>`);
  await page.addStyleTag({ content: css + (rootFontSize ? `\nhtml { font-size: ${rootFontSize}; }` : "") });
  return page;
}

const groups = (page) => page.evaluate(() => [...document.querySelectorAll(".workspace-directory details")].map((node) => {
  const box = node.getBoundingClientRect();
  return { name: node.querySelector("summary").textContent.trim(), x: Math.round(box.x), y: Math.round(box.y), bottom: Math.round(box.bottom) };
}));

describe("member Settings' groups", () => {
  it("lists the groups in the two stacks' reading order", () => {
    const host = document.createElement("div");
    host.innerHTML = overviewMarkup();
    const stacks = [...host.querySelectorAll(".workspace-directory > .workspace-directory__stack")];
    expect(stacks.map((stack) => [...stack.querySelectorAll("summary")].map((node) => node.textContent.trim())))
      .toEqual([ORDER.slice(0, 2), ORDER.slice(2)]);
  });

  it("at a wide width puts the stacks side by side, and opening a group moves nothing in the other stack", async () => {
    const page = await open(1280);
    try {
      const before = await groups(page);
      expect(before.map(({ name }) => name)).toEqual(ORDER);
      expect(before[2].x).toBeGreaterThan(before[0].x);
      expect(before[2].y).toBe(before[0].y);
      await page.locator("summary", { hasText: "Account & security" }).click();
      const after = await groups(page);
      // Its own stack makes room under it ...
      expect(after[1].y).toBeGreaterThan(before[1].y);
      // ... and the other stack is where it was.
      expect(after.slice(2).map(({ x, y }) => ({ x, y }))).toEqual(before.slice(2).map(({ x, y }) => ({ x, y })));
    } finally { await page.close(); }
  }, 30_000);

  // Ledger 1361 follow-up: the help line spans every track, so at a wide
  // directory a third or fourth track would stay drawn and narrow the stacks.
  it.each([1280, 1920, 2560])("at %ipx draws exactly two tracks and the second stack reaches the directory's right edge", async (width) => {
    const page = await open(width);
    try {
      const shape = await page.evaluate(() => {
        const directory = document.querySelector(".workspace-directory");
        const box = directory.getBoundingClientRect();
        const style = getComputedStyle(directory);
        const stacks = [...directory.querySelectorAll(":scope > .workspace-directory__stack")].map((node) => node.getBoundingClientRect());
        return {
          tracks: style.gridTemplateColumns.trim().split(/\s+/).length,
          contentRight: box.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth),
          contentLeft: box.left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth),
          stacks: stacks.map(({ left, right }) => ({ left, right })),
        };
      });
      expect(shape.tracks).toBe(2);
      expect(Math.abs(shape.stacks[0].left - shape.contentLeft)).toBeLessThanOrEqual(1);
      expect(Math.abs(shape.stacks[1].right - shape.contentRight)).toBeLessThanOrEqual(1);
      expect(Math.abs((shape.stacks[0].right - shape.stacks[0].left) - (shape.stacks[1].right - shape.stacks[1].left))).toBeLessThanOrEqual(1);
    } finally { await page.close(); }
  }, 30_000);

  it.each([
    ["a narrow width", 390, null],
    ["200% text", 1280, "200%"],
  ])("at %s is one column in the same order, and the keyboard follows it", async (_case, width, rootFontSize) => {
    const page = await open(width, { rootFontSize });
    try {
      const shown = await groups(page);
      expect(shown.map(({ name }) => name)).toEqual(ORDER);
      expect(new Set(shown.map(({ x }) => x)).size).toBe(1);
      for (let index = 1; index < shown.length; index += 1) expect(shown[index].y).toBeGreaterThanOrEqual(shown[index - 1].bottom);
      // The page menu's controls come first; the groups follow in order.
      const focused = [];
      for (let step = 0; step < ORDER.length + 6 && focused.length < ORDER.length; step += 1) {
        await page.keyboard.press("Tab");
        const name = await page.evaluate(() => (document.activeElement?.tagName === "SUMMARY" ? document.activeElement.textContent.trim() : null));
        if (name) focused.push(name);
      }
      expect(focused).toEqual(ORDER);
    } finally { await page.close(); }
  }, 30_000);
});

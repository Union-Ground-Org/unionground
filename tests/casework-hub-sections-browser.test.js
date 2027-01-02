import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// #12849 (U10-65, U10-71, U04-R2-41, U04-63): on the coordinator's and the
// steward's Casework hub the tools were chat-bubble cards inside the hub's
// bordered panel, stacked with no gap, so borders doubled and corners
// collided. They are sections of the one panel now: no card border, radius or
// shadow of their own, the panel's full width, and one light line between them.
let browser;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = (await Promise.all(["sg-tokens.css", "styles.css", "components/workspacePages.css", "components/caseworkHubPanel.css"]
  .map((path) => readFile(join(root, "src", path), "utf8")))).join("\n");
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

const section = (id, title) => `<article id="${id}" class="thread-message thread-message--steward cwk-hub-section"><h3>${title}</h3><p>Help text.</p></article>`;
const hub = `<section class="cwk-panel cwk-hub" id="casework-center">
  <div class="cwk-panel__head"><div class="cwk-panel__heading"><h2>Casework hub</h2></div></div>
  <nav class="workspace-subpages cwk-hub-tools"><a href="#casework-hub-bargaining">Bargaining</a></nav>
  <div class="cwk-grid">
    <div class="cwk-col">${section("casework-hub-bargaining", "Bargaining")}</div>
    <div class="cwk-col">${section("casework-hub-intake", "Intake draft")}${section("casework-hub-templates", "Checklist templates")}${section("casework-hub-patterns", "Retaliation pattern review")}</div>
  </div>
  ${section("casework-hub-history", "Case history")}
</section>`;

it.each([["workspace page", true], ["dashboard", false]])("draws the hub's tools as sections of one panel (%s)", async (_label, workspacePage) => {
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  await page.route("**/*", (route) => route.abort());
  try {
    await page.setContent(`<div class="sg-app" data-workspace-theme="union-ground"><div class="${workspacePage ? "workspace-pages" : ""}" style="width:800px">${hub}</div></div>`);
    await page.addStyleTag({ content: css });
    const result = await page.evaluate(() => {
      const panel = document.querySelector(".cwk-panel").getBoundingClientRect();
      return [...document.querySelectorAll(".cwk-hub-section")].map((node) => {
        const style = getComputedStyle(node);
        const box = node.getBoundingClientRect();
        return {
          id: node.id,
          shadow: style.boxShadow,
          radius: style.borderTopRightRadius,
          sides: [style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
          top: style.borderTopWidth,
          inPanel: box.left >= panel.left && box.right <= panel.right && box.bottom <= panel.bottom,
        };
      });
    });
    expect(result).toHaveLength(5);
    for (const item of result) {
      expect(item.shadow).toBe("none");
      expect(item.radius).toBe("0px");
      expect(item.sides).toEqual(["0px", "0px", "0px"]);
      expect(item.inPanel).toBe(true);
    }
    // The first tool sits under the tool index's own line; every later one
    // has exactly one light line above it.
    expect(result[0].top).toBe("0px");
    expect(result.slice(1).map((item) => item.top)).toEqual(["1px", "1px", "1px", "1px"]);
  } finally { await page.close(); }
});

it("stacks the hub's sections with no gap and no doubled line on a workspace page", async () => {
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  await page.route("**/*", (route) => route.abort());
  try {
    await page.setContent(`<div class="sg-app" data-workspace-theme="union-ground"><div class="workspace-pages" style="width:800px">${hub}</div></div>`);
    await page.addStyleTag({ content: css });
    const edges = await page.evaluate(() => [...document.querySelectorAll(".cwk-hub-section")].map((node) => {
      const box = node.getBoundingClientRect();
      return [Math.round(box.top), Math.round(box.bottom)];
    }));
    for (let index = 1; index < edges.length; index += 1) expect(edges[index][0]).toBe(edges[index - 1][1]);
  } finally { await page.close(); }
});

// #12841 (U04-54, U10-68, U10-R2-19): the hub's rows were 11 px names over
// 12 px lines and smaller notes beside 48 px buttons. A name is 14 px with
// its status chip (12 px) on the same line; every line and note is 13 px.
it("sets the hub's names at 14 px and every line and note at 13 px", async () => {
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  await page.route("**/*", (route) => route.abort());
  const workspace = `<section class="cwk-hub-workspace"><p><strong id="w1-title">Spring wage reopener</strong> <span class="cwk-chip cwk-chip--new">Live</span><br /><small>Mar 3, 2026, 9:00 AM EST</small></p><p class="cwk-hub-workspace__summary"><small>4 proposals · 1 overdue</small></p><button class="cwk-btn cwk-btn--ghost cwk-hub-toggle" type="button">Open workspace</button></section>`;
  const pattern = `<form class="stack-form"><p><strong>Tom Vacarro · 2 reports</strong><br />Open<br /><small>Two reports name the same supervisor.</small></p></form>`;
  try {
    await page.setContent(`<div class="sg-app" data-workspace-theme="union-ground"><div style="width:800px"><section class="cwk-panel cwk-hub"><article class="thread-message thread-message--steward cwk-hub-section"><h3>Bargaining</h3><p>Help text.</p>${workspace}</article><article class="thread-message thread-message--steward cwk-hub-section"><h3>Retaliation pattern review</h3>${pattern}</article></section></div></div>`);
    await page.addStyleTag({ content: css });
    const sizes = await page.evaluate(() => {
      const size = (selector) => [...document.querySelectorAll(selector)].map((node) => getComputedStyle(node).fontSize);
      const name = document.querySelector(".cwk-hub-workspace strong").getBoundingClientRect();
      const chip = document.querySelector(".cwk-hub-workspace .cwk-chip").getBoundingClientRect();
      return { names: size(".cwk-hub-section strong"), lines: size(".cwk-hub-section p"), notes: size(".cwk-hub-section small"), chip: size(".cwk-hub-workspace .cwk-chip"), chipOnNameLine: Math.abs((chip.top + chip.bottom) / 2 - (name.top + name.bottom) / 2) < 6 };
    });
    expect(sizes.names).toEqual(["14px", "14px"]);
    expect(new Set([...sizes.lines, ...sizes.notes])).toEqual(new Set(["13px"]));
    expect(sizes.chip).toEqual(["12px"]);
    expect(sizes.chipOnNameLine).toBe(true);
  } finally { await page.close(); }
});

it("keeps the hub’s title and search fields reachable at 320 CSS pixels", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 760 } });
  await page.route("**/*", route => route.abort());
  try {
    await page.setContent(`<main class="sg-app" data-workspace-theme="union-ground">
      <article class="cwk-hub-section"><form class="stack-form">
        <label>Título de la propuesta<input name="title"></label>
        <label>Buscar<input type="search"></label>
      </form></article></main>`);
    await page.addStyleTag({ content: css });
    for (const field of await page.locator("input").all()) {
      const box = await field.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
    }
  } finally { await page.close(); }
});

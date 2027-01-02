import { expectFernSystemB } from "./helpers/fern-system-b.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "@playwright/test";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// Record #13874: System B roles and 10px shape.
// Every stylesheet is loaded; unchanged chips, rows and toggles stay pinned
// to their previously measured values. Action roles use this edition's colors.
const globalSheets = ["sg-tokens.css", "styles.css", "coordinator-theme.css", "motion.css", "popups.css"];
async function cssFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map((entry) => entry.isDirectory()
    ? cssFiles(join(dir, entry.name)) : entry.name.endsWith(".css") ? [join(dir, entry.name)] : []))).flat();
}
const componentSheets = (await cssFiles(resolve("src"))).sort().filter((path) => !globalSheets.some((name) => path === resolve("src", name)));
const joinSheets = async (paths) => (await Promise.all(paths.map((path) => readFile(path, "utf8")))).join("\n").replace(/url\("\/assets\/[^"()]+\.woff2"\)/g, "none");
const css = await joinSheets([...globalSheets.map((name) => resolve("src", name)), ...componentSheets]);
const keys = ["borderTopStyle", "borderTopWidth", "borderTopColor", "borderTopLeftRadius", "backgroundColor", "backgroundImage", "color", "fontWeight", "textDecorationLine", "opacity"];

let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

// Chromium reports a 1.5px edge as 1px here, so edges are checked by style and colour.
async function measure(theme, { html, styles = css }) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  try {
    await page.route("**/*", (route) => route.abort());
    await page.setContent(`<!doctype html><html><body><div class="sg-app" data-workspace-theme="${theme}" data-fern-layout=""><main>${html}</main></div></body></html>`);
    await page.addStyleTag({ content: styles });
    return await page.evaluate((names) => Object.fromEntries([...document.querySelectorAll("[id]")].map((element) => {
      const style = getComputedStyle(element);
      return [element.id, Object.fromEntries(names.map((name) => [name, style[name]]))];
    })), keys);
  } finally { await page.close(); }
}

const AREA10_FERN_UNCHANGED = {};
const AREA10_FERN_ROLES = {
  "onDark": [
    "p-open"
  ],
  "secondary": [
    "p-follow",
    "p-note"
  ],
  "destructive": [
    "p-unpin"
  ]
};
const area10Markup = `<div class="screen cwk-screen cwk-screen--fern" data-fern-steward-tool="steward-caseload"><div class="cwk-plane"><aside class="cwk-compass"><button type="button" class="cwk-btn cwk-btn--gold cwk-btn--wide cwk-compass__cta" id="p-open">Open Compass</button></aside></div></div><div class="home"><section class="home-card compass-pins"><div class="compass-pins__actions"><button type="button" class="outline-pill" id="p-follow">Ask a follow-up</button><button type="button" class="outline-pill outline-pill--destructive" id="p-unpin">Unpin</button></div></section></div><div class="mcases"><section class="compass-case-help"><button type="button" class="outline-pill" id="p-note">Add as a case note</button></section></div>`;

describe("button system B on Compass's buttons (area 10)", () => {
  it("draws every button in this edition's colors and System B roles", async () => {
    expectFernSystemB(await measure("union-ground", { html: area10Markup }), AREA10_FERN_UNCHANGED, AREA10_FERN_ROLES);
  }, 60_000);

  it("draws the desk's Open Compass as the dark band's white primary, not gold, and the Compass pills as System B", async () => {
    const proxy = await measure("union-ground", { html: area10Markup });
    expect(proxy["p-open"]).toMatchObject({ borderTopLeftRadius: "10px", borderTopStyle: "solid", borderTopColor: "rgb(255, 255, 255)", backgroundColor: "rgb(255, 255, 255)", color: "rgb(14, 64, 52)", fontWeight: "600" });
    for (const id of ["p-follow", "p-note"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", borderTopColor: "rgb(14, 64, 52)", color: "rgb(14, 64, 52)" });
    // Unpinning an answer removes it from Home: the destructive kind, unlike the follow-up beside it.
    expect(proxy["p-unpin"]).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", borderTopColor: "rgb(144, 61, 38)", color: "rgb(144, 61, 38)" });
  }, 60_000);
});

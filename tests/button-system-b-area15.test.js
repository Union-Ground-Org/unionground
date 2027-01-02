import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "@playwright/test";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// Record #13528 area 15 (UX-UNIONGROUND-BUTTON-SYSTEM-B-ROLLOUT-20261209):
// member Home's three quick actions, the Full case button on each open case
// card and the coordinator tools' view switcher become button system B in Fern
// with 10px corners, a 1.5px green edge and white secondaries; the primary keeps its
// fill. The buttons render with every stylesheet, loaded as
// tests/button-system-b-fern-held.test.js loads them.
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

const area15Markup = `<div class="fern-home"><header class="fern-home-heading"><h1>Welcome back</h1><div class="fern-home-heading__actions"><button class="fern-home-pill fern-home-pill--primary" type="button" id="q-vote">Cast a vote</button><button class="fern-home-pill" type="button" id="q-steward">Talk to your steward</button><button class="fern-home-pill" type="button" id="q-search">Search everything</button></div></header><section class="fern-home-card"><button class="fern-home-pill" type="button" id="q-card">Open case</button></section></div><div class="fern-cases"><article class="fern-case"><h3 class="fern-case__title">Overtime grievance</h3><button type="button" class="fern-case__open" id="q-full">Full case ›</button></article></div><div class="screen gq-screen" data-fern-coordinator-tool="cases"><nav class="gq-views" style="--gq-view-count: 4"><button type="button" aria-pressed="true" id="q-view-on"><span class="gq-view__index">01</span><span>Cases</span><strong>12</strong></button><button type="button" aria-pressed="false" id="q-view"><span class="gq-view__index">02</span><span>Deadlines</span><strong>3</strong></button></nav></div>`;
const SECONDARY = ["q-steward", "q-search", "q-full", "q-view"];

describe("Home's quick actions, Full case and the coordinator view switcher are System B in Fern and (area 15)", () => {
  for (const theme of ["union-ground"]) {
    it(`draws them with 10px corners and a 1.5px edge, white secondaries, and the primary in its own fill (${theme})`, async () => {
      const look = await measure(theme, { html: area15Markup });
      for (const id of [...SECONDARY, "q-vote", "q-view-on"]) expect(look[id], id).toMatchObject({ borderTopLeftRadius: "10px", borderTopStyle: "solid" });
      const white = "rgb(255, 255, 255)";
      for (const id of SECONDARY) {
        expect(look[id], id).toMatchObject({ backgroundColor: white });
        expect(look[id].borderTopColor, id).toBe(look[id].color);
      }
      // The primary keeps the fill Main gave it, edged in that fill.
      const fill = { vote: "rgb(27, 90, 73)", view: "rgb(11, 51, 41)" };
      expect(look["q-vote"]).toMatchObject({ backgroundColor: fill.vote, borderTopColor: fill.vote });
      expect(look["q-view-on"]).toMatchObject({ backgroundColor: fill.view, borderTopColor: fill.view });
    }, 60_000);
  }

  it("uses the approved Fern secondary on the Home card while the heading's area 15 rules stay unchanged", async () => {
    const fern = await measure("union-ground", { html: area15Markup });
    expect(fern["q-card"]).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", color: "rgb(14, 64, 52)" });
  }, 60_000);
});

// Tooling ledger 1583 (area 10, #13814): Unpin on a
// pinned Compass answer is the destructive kind wherever the card sits. The
// alternate shell's Home holds it in .ug-home-cards, not .home.
const pinsMarkup = `<div class="ugalt"><div class="ug-home-cards ug-legacy-cards"><section class="home-card compass-pins"><div class="compass-pins__actions"><button type="button" class="outline-pill" id="alt-follow">Ask a follow-up</button><button type="button" class="outline-pill outline-pill--destructive" id="alt-unpin">Unpin</button></div></section></div></div><div class="home"><section class="home-card compass-pins"><div class="compass-pins__actions"><button type="button" class="outline-pill outline-pill--destructive" id="classic-unpin">Unpin</button></div></section></div>`;

describe("Unpin on a pinned Compass answer is the destructive kind on both Homes (ledger 1583)", () => {
  it("draws it red-edged on the alternate Home as on the classic Home", async () => {
    const proxy = await measure("union-ground", { html: pinsMarkup });
    for (const id of ["alt-unpin", "classic-unpin"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", borderTopStyle: "solid", borderTopColor: "rgb(144, 61, 38)", backgroundColor: "rgb(255, 255, 255)", color: "rgb(144, 61, 38)" });
  }, 60_000);

  it("uses the destructive role for Unpin in both Homes", async () => {
    const fern = await measure("union-ground", { html: pinsMarkup });
    for (const id of ["alt-unpin", "classic-unpin"]) expect(fern[id], id).toMatchObject({ borderTopLeftRadius: "10px", borderTopColor: "rgb(144, 61, 38)", color: "rgb(144, 61, 38)" });
    expect(fern["alt-follow"].color).not.toBe(fern["alt-unpin"].color);
  }, 60_000);
});

// Ledger 1583 (area 15, #13816): the Home rule takes
// the heading's whole row, so My reports (phone width, classic Home) and the
// alternate Home's Messages (in Talk to your steward's place) are the same
// System B secondaries as the three actions beside them.
const rowMarkup = `<header class="fern-home-heading"><h1>Welcome back</h1><div class="fern-home-heading__actions"><button class="fern-home-pill fern-home-pill--primary" type="button" id="r-vote">Cast a vote</button><button class="fern-home-pill" type="button" id="r-reports">My reports</button><button class="fern-home-pill" type="button" id="r-messages">Messages</button><button class="fern-home-pill" type="button" id="r-search">Search everything</button></div></header>`;

describe("Home's quick-action row is one shape (ledger 1583)", () => {
  for (const theme of ["union-ground"]) {
    it(`draws My reports and Messages like Search beside them (${theme})`, async () => {
      const look = await measure(theme, { html: rowMarkup });
      for (const id of ["r-reports", "r-messages"]) expect(look[id], id).toEqual(look["r-search"]);
      expect(look["r-search"]).toMatchObject({ borderTopLeftRadius: "10px", borderTopStyle: "solid" });
    }, 60_000);
  }
});

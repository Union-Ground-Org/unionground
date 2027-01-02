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

// Ledger 1351 (U02-R2-76, #13795, merged Dec 10, 2026): Pulse's plain and
// remove buttons are 600 weight in Fern, not 400; the primary keeps 650.
const AREA8_FERN_UNCHANGED = {
  "o-pressed": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(79, 90, 84)",
    "borderTopLeftRadius": "9px",
    "backgroundColor": "rgb(235, 231, 220)",
    "backgroundImage": "none",
    "color": "rgb(20, 32, 28)",
    "fontWeight": "800",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "o-row": {
    "borderTopStyle": "none",
    "borderTopWidth": "0px",
    "borderTopColor": "rgb(20, 32, 28)",
    "borderTopLeftRadius": "0px",
    "backgroundColor": "rgba(0, 0, 0, 0)",
    "backgroundImage": "none",
    "color": "rgb(20, 32, 28)",
    "fontWeight": "400",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "o-tab": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(11, 51, 41)",
    "borderTopLeftRadius": "99px",
    "backgroundColor": "rgb(11, 51, 41)",
    "backgroundImage": "none",
    "color": "rgb(255, 255, 255)",
    "fontWeight": "800",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "w-chip": {
    "borderTopStyle": "none",
    "borderTopWidth": "0px",
    "borderTopColor": "rgb(61, 74, 68)",
    "borderTopLeftRadius": "99px",
    "backgroundColor": "rgb(235, 231, 220)",
    "backgroundImage": "none",
    "color": "rgb(61, 74, 68)",
    "fontWeight": "800",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "a-tab": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(14, 64, 52)",
    "borderTopLeftRadius": "999px",
    "backgroundColor": "rgb(255, 255, 255)",
    "backgroundImage": "none",
    "color": "rgb(14, 64, 52)",
    "fontWeight": "800",
    "textDecorationLine": "none",
    "opacity": "1"
  }
};
const AREA8_FERN_ROLES = {
  "primary": [
    "o-primary",
    "o-oi",
    "o-xus-go",
    "c-primary",
    "w-primary",
    "w-go",
    "a-pulse-primary"
  ],
  "secondary": [
    "o-ghost",
    "o-plain",
    "o-refresh",
    "o-pill",
    "o-pill-toggle",
    "o-oi-secondary",
    "o-xus",
    "c-secondary",
    "w-ghost",
    "a-pulse",
    "a-plane"
  ],
  "destructive": [
    "o-withdraw",
    "o-disconnect",
    "o-pill-remove",
    "o-oi-withdraw",
    "o-delete",
    "w-danger",
    "a-pulse-remove"
  ],
  "disabled": [
    "o-held",
    "c-held",
    "w-held"
  ],
  "onDark": [
    "a-export"
  ]
};
const area8Markup = `<div class="hub2 ug-rec-hub"><div class="hub2-panel"><button class="hub2-btn hub2-btn--primary" id="o-primary">New space</button><button class="hub2-btn hub2-btn--ghost" id="o-ghost">Archived spaces</button><button class="hub2-btn" id="o-plain">Withdraw claim</button><button class="hub2-btn hub2-btn--destructive" id="o-withdraw">Withdraw</button><button class="hub2-btn hub2-btn--ghost" aria-pressed="true" id="o-pressed">Archive</button><button class="hub2-btn hub2-btn--ghost" id="o-held" disabled>Save</button><button class="hub2-rowbtn" id="o-row">Overtime scheduling</button><button class="hub2-tab" aria-pressed="true" id="o-tab">Spaces</button></div><div class="knowledge-workspace"><button class="hub2-btn hub2-btn--ghost" id="o-refresh">Refresh files</button><button class="hub2-btn hub2-btn--ghost hub2-btn--destructive" id="o-disconnect">Disconnect</button></div><form class="stack-form"><button type="button" class="outline-pill" id="o-pill">Add line</button><button type="button" class="outline-pill outline-pill--destructive" id="o-pill-remove">Remove line 1</button><button type="button" class="outline-pill" aria-expanded="false" id="o-pill-toggle">Spanish</button></form><div class="oi-actions"><button class="oi-button" id="o-oi">Save</button><button class="oi-button oi-button--secondary" id="o-oi-secondary">Open</button><button class="oi-button oi-button--secondary oi-button--destructive" id="o-oi-withdraw">Withdraw</button></div><div class="xus-btnrow"><button class="xus-btn xus-btn--go" id="o-xus-go">Send</button><button class="xus-btn" id="o-xus">Cancel</button></div><div class="hub2-lifecycle"><article class="hub2-lifecycle__card hub2-lifecycle__card--danger"><button class="hub2-btn hub2-btn--danger" id="o-delete">Delete my account</button></article></div></div><section class="coord-desk" data-fern-coordination=""><div class="coord-card"><button class="coord-button" id="c-primary">Join</button><button class="coord-button coord-button--secondary" id="c-secondary">Complete</button><button class="coord-button" id="c-held" disabled>Send</button></div></section><div class="screen fern-workload"><div class="mwl-actions"><button class="mwl-btn mwl-btn--primary" id="w-primary">Log hours</button><button class="mwl-btn mwl-btn--go" id="w-go">Save</button><button class="mwl-btn mwl-btn--ghost" id="w-ghost">Download CSV</button><button class="mwl-btn mwl-btn--danger" id="w-danger">Clear all</button><button class="mwl-btn mwl-btn--primary" id="w-held" disabled>Save</button><button class="mwl-chip" id="w-chip">This week</button></div></div><section class="screen mi1-ana"><header class="phead mi1-ana__head"><button class="mi1-ana__button" id="a-export">Export CSV</button></header><div class="mi1-ana__sections"><button class="outline-pill mi1-ana__tab" aria-pressed="true" id="a-tab">Overview</button></div><div class="pulse-saved"><button class="pulse-button pulse-button--primary" id="a-pulse-primary">Build a chart</button><button class="pulse-button" id="a-pulse">Edit</button><button class="pulse-button pulse-button--destructive" id="a-pulse-remove">Remove</button><button class="plane-button" id="a-plane">Word this digest</button></div></section>`;
// Each sheet can load before its view's Fern-layout sheet in a build.
const area8Sheets = ["src/views/organizeButtons.css", "src/features/coordination/ui/coordinationButtons.css", "src/views/workloadButtons.css", "src/features/analytics/analyticsButtons.css"].map((path) => resolve(path));
const area8FirstCss = await joinSheets([...globalSheets.map((name) => resolve("src", name)), ...area8Sheets, ...componentSheets.filter((path) => !area8Sheets.includes(path))]);

const GREEN = "rgb(14, 64, 52)";
const WHITE = "rgb(255, 255, 255)";
const RED = "rgb(144, 61, 38)";

describe("button system B on Organize, Coordination, Workload and Analytics (area 8)", () => {
  it("draws every button in this edition's colors and System B roles", async () => {
    expectFernSystemB(await measure("union-ground", { html: area8Markup }), AREA8_FERN_UNCHANGED, AREA8_FERN_ROLES);
  }, 60_000);

  it("draws them as System B, Analytics' header button by the dark-band rule, and keeps toggles, tabs, rows and chips", async () => {
    const proxy = await measure("union-ground", { html: area8Markup });
    for (const id of ["o-primary", "o-oi", "o-xus-go", "c-primary", "w-primary", "w-go", "a-pulse-primary"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", borderTopStyle: "solid", backgroundColor: GREEN, color: WHITE, fontWeight: "600" });
    for (const id of ["o-ghost", "o-plain", "o-refresh", "o-pill", "o-pill-toggle", "o-oi-secondary", "o-xus", "c-secondary", "w-ghost", "a-pulse", "a-plane"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: WHITE, borderTopStyle: "solid", borderTopColor: GREEN, color: GREEN });
    for (const id of ["o-held", "c-held", "w-held"]) expect(proxy[id], id).toMatchObject({ borderTopStyle: "dashed", backgroundColor: WHITE, opacity: "1" });
    expect(proxy["a-export"]).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: WHITE, borderTopColor: WHITE, color: GREEN });
    // As Proxy drew them on Main.
    expect(proxy["o-pressed"]).toMatchObject({ borderTopLeftRadius: "9px", fontWeight: "800" });
    expect(proxy["o-tab"].borderTopLeftRadius).toBe("99px");
    expect(proxy["o-row"]).toMatchObject({ borderTopStyle: "none", backgroundColor: "rgba(0, 0, 0, 0)" });
    expect(proxy["w-chip"].borderTopLeftRadius).toBe("99px");
    expect(proxy["a-tab"]).toMatchObject({ borderTopLeftRadius: "999px", fontWeight: "800" });
  }, 60_000);

  // Deleting the account and clearing every workload entry were red on Main;
  // withdrawing a leadership claim, a partner offer or a connection profile,
  // archiving or emptying a knowledge collection, clearing a source,
  // disconnecting Drive, removing a budget line, retiring an article and
  // removing a saved chart were drawn like the step beside them.
  it("draws each step that removes, withdraws or disconnects as the red-edged destructive kind, unlike the step beside it", async () => {
    const proxy = await measure("union-ground", { html: area8Markup });
    for (const id of ["o-withdraw", "o-disconnect", "o-pill-remove", "o-oi-withdraw", "o-delete", "w-danger", "a-pulse-remove"]) {
      expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: WHITE, borderTopStyle: "solid", borderTopColor: RED, color: RED });
    }
    expect(proxy["o-disconnect"].borderTopColor).not.toBe(proxy["o-refresh"].borderTopColor);
    expect(proxy["o-pill-remove"].borderTopColor).not.toBe(proxy["o-pill"].borderTopColor);
    expect(proxy["a-pulse-remove"].borderTopColor).not.toBe(proxy["a-pulse"].borderTopColor);
  }, 60_000);

  it("draws the same when the views' sheets load before their Fern-layout sheets", async () => {
    const sorted = await measure("union-ground", { html: area8Markup });
    expect(await measure("union-ground", { html: area8Markup, styles: area8FirstCss })).toEqual(sorted);
    expectFernSystemB(await measure("union-ground", { html: area8Markup, styles: area8FirstCss }), AREA8_FERN_UNCHANGED, AREA8_FERN_ROLES);
  }, 60_000);
});

// Ledger 1552 (#13772): the alternate shell's campaign
// page carries the same collective-actions marker as the classic view. Its
// staff hint button keeps the look Main gave it before area 7, whatever loaded
// earlier in the visit.
const ALT_HINT_PROXY_BEFORE_AREA_7 = {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"99px","backgroundColor":"rgb(255, 255, 255)","backgroundImage":"none","color":"rgb(13, 36, 30)","fontWeight":"700","textDecorationLine":"none","opacity":"1"};
const altCampaignMarkup = `<div class="ug-ta-page ug-ta-campaign" data-mi1-surface="collective-actions" data-fern-campaign-workspace=""><div class="oi-state staff-authoring-hint"><button class="oi-button oi-button--secondary" id="alt-hint">Ask an organizer</button></div></div>`;

describe("the alternate shell's campaign page keeps its own button look (ledger 1552)", () => {
  it("draws its staff hint as Main drew it before area 7", async () => {
    expect((await measure("union-ground", { html: altCampaignMarkup }))["alt-hint"]).toEqual(ALT_HINT_PROXY_BEFORE_AREA_7);
  }, 60_000);
});

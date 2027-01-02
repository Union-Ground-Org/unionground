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
const AREA7_FERN_UNCHANGED = {
  "e-icon": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(79, 90, 84)",
    "borderTopLeftRadius": "10px",
    "backgroundColor": "rgb(235, 231, 220)",
    "backgroundImage": "none",
    "color": "rgb(20, 32, 28)",
    "fontWeight": "700",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "k-chip-on": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(14, 64, 52)",
    "borderTopLeftRadius": "99px",
    "backgroundColor": "rgb(11, 51, 41)",
    "backgroundImage": "none",
    "color": "rgb(255, 255, 255)",
    "fontWeight": "700",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "k-chip": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(79, 90, 84)",
    "borderTopLeftRadius": "99px",
    "backgroundColor": "rgb(255, 255, 255)",
    "backgroundImage": "none",
    "color": "rgb(20, 32, 28)",
    "fontWeight": "700",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "k-icon": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(79, 90, 84)",
    "borderTopLeftRadius": "10px",
    "backgroundColor": "rgb(255, 255, 255)",
    "backgroundImage": "none",
    "color": "rgb(20, 32, 28)",
    "fontWeight": "800",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "k-icon-danger": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(144, 61, 38)",
    "borderTopLeftRadius": "10px",
    "backgroundColor": "rgb(255, 255, 255)",
    "backgroundImage": "none",
    "color": "rgb(144, 61, 38)",
    "fontWeight": "800",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "a-link": {
    "borderTopStyle": "none",
    "borderTopWidth": "0px",
    "borderTopColor": "rgb(27, 110, 73)",
    "borderTopLeftRadius": "0px",
    "backgroundColor": "rgba(0, 0, 0, 0)",
    "backgroundImage": "none",
    "color": "rgb(27, 110, 73)",
    "fontWeight": "700",
    "textDecorationLine": "underline",
    "opacity": "1"
  }
};
const AREA7_FERN_ROLES = {
  "primary": [
    "e-go",
    "k-go",
    "a-join"
  ],
  "secondary": [
    "e-toggle",
    "e-plain",
    "e-cancel-keep",
    "e-agenda-up",
    "k-quiet",
    "k-close",
    "k-plain",
    "k-save-period",
    "a-save"
  ],
  "destructive": [
    "e-delete",
    "e-cancel-confirm",
    "e-agenda-remove",
    "k-remove-period",
    "a-withdraw"
  ],
  "disabled": [
    "e-held",
    "k-held",
    "a-held"
  ],
  "onDark": [
    "e-new"
  ]
};
const area7Markup = `
<div class="screen" data-fern-events-desk=""><header class="phead sg-page-header"><div class="phead__actions"><span class="events-desk__header-action"><button class="xus-btn xus-btn--go" id="e-new">New event</button></span></div></header><section class="xus-card"><button class="xus-btn xus-event-group__toggle" id="e-toggle">Show 48 past events</button><div class="xus-btnrow"><button class="xus-btn" id="e-plain">Edit event</button><button class="xus-btn xus-btn--go" id="e-go">Publish</button><button class="xus-btn xus-btn--danger" id="e-delete">Delete event</button><button class="xus-btn" id="e-held" disabled>Publish draft</button><button class="xus-btn xus-btn--icon" id="e-icon" aria-label="Close">×</button></div><div class="xus-btnrow"><button class="xus-btn xus-btn--go xus-btn--destructive" id="e-cancel-confirm">Cancel this event</button><button class="xus-btn" id="e-cancel-keep">Keep the event</button></div><div class="xus-btnrow"><button class="xus-btn" id="e-agenda-up">Move up</button><button class="xus-btn xus-btn--destructive" id="e-agenda-remove">Remove item 1</button></div></section></div><section class="campaigns-screen" data-fern-campaign-workspace=""><div class="cam-filters"><button aria-pressed="true" id="k-chip-on">All 1</button><button aria-pressed="false" id="k-chip">Drafts 1</button></div><div class="cam-actions"><button class="cam-btn cam-btn--go" id="k-go">New campaign</button><button class="cam-btn cam-btn--quiet" id="k-quiet">Edit</button><button class="cam-btn cam-btn--close" id="k-close">Close campaign</button><button class="cam-btn" id="k-plain">Try again</button><button class="cam-btn cam-btn--go" id="k-held" disabled>Save draft</button></div><div class="cam-actions"><button class="cam-btn cam-btn--quiet" id="k-save-period">Save period</button><button class="cam-btn cam-btn--quiet cam-btn--destructive" id="k-remove-period">Remove period</button></div><div class="cam-order"><button class="cam-icon-btn" id="k-icon" aria-label="Move up">↑</button><button class="cam-icon-btn cam-icon-btn--danger" id="k-icon-danger" aria-label="Remove option">×</button></div></section><section class="oi-shell" data-mi1-surface="collective-actions" data-fern-campaign-workspace=""><div class="oi-actions"><button class="oi-button" id="a-join">Join action</button><button class="oi-button oi-button--secondary oi-button--destructive" id="a-withdraw">Withdraw</button><button class="oi-button oi-button--secondary" id="a-save">Save action</button><button class="oi-button" id="a-held" disabled>Join action</button></div><details class="oi-export" open><summary>Export</summary><div><button class="oi-link" id="a-link">Signed</button></div></details></section>`;
// Either sheet can load before its view's Fern-layout sheet in a build.
const area7Sheets = ["src/views/eventsDeskButtons.css", "src/views/campaignButtons.css"].map((path) => resolve(path));
const area7FirstCss = await joinSheets([...globalSheets.map((name) => resolve("src", name)), ...area7Sheets, ...componentSheets.filter((path) => !area7Sheets.includes(path))]);

describe("button system B on the Events desk, Campaigns and Collective actions (area 7)", () => {
  it("draws every button in this edition's colors and System B roles", async () => {
    expectFernSystemB(await measure("union-ground", { html: area7Markup }), AREA7_FERN_UNCHANGED, AREA7_FERN_ROLES);
  }, 60_000);

  it("draws them as System B, the Events desk header's button by the dark-band rule, and keeps chips, icons and links", async () => {
    const proxy = await measure("union-ground", { html: area7Markup });
    for (const id of ["e-go", "k-go", "a-join"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", borderTopStyle: "solid", backgroundColor: "rgb(14, 64, 52)", color: "rgb(255, 255, 255)", fontWeight: "600" });
    for (const id of ["e-toggle", "e-plain", "e-cancel-keep", "e-agenda-up", "k-quiet", "k-close", "k-plain", "k-save-period", "a-save"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", borderTopStyle: "solid", borderTopColor: "rgb(14, 64, 52)", color: "rgb(14, 64, 52)" });
    for (const id of ["e-held", "k-held", "a-held"]) expect(proxy[id], id).toMatchObject({ borderTopStyle: "dashed", backgroundColor: "rgb(255, 255, 255)", opacity: "1" });
    expect(proxy["e-new"]).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", borderTopColor: "rgb(255, 255, 255)", color: "rgb(14, 64, 52)" });
    for (const id of ["k-chip-on", "k-chip"]) expect(proxy[id].borderTopLeftRadius, id).toBe("99px");
    expect(proxy["e-icon"]).toMatchObject({ backgroundColor: "rgb(235, 231, 220)", fontWeight: "700" });
    expect(proxy["k-icon"].fontWeight).toBe("800");
    expect(proxy["a-link"]).toMatchObject({ borderTopStyle: "none", backgroundColor: "rgba(0, 0, 0, 0)" });
  }, 60_000);

  // Deleting an event or a draft was red on Main; cancelling an event,
  // removing an agenda item, removing a nomination period and withdrawing
  // from a collective action were drawn like the step beside them.
  it("draws each step that removes or revokes as the red-edged destructive kind, unlike the step beside it", async () => {
    const proxy = await measure("union-ground", { html: area7Markup });
    for (const id of ["e-delete", "e-cancel-confirm", "e-agenda-remove", "k-remove-period", "a-withdraw"]) {
      expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", borderTopStyle: "solid", borderTopColor: "rgb(144, 61, 38)", color: "rgb(144, 61, 38)" });
    }
    expect(proxy["e-cancel-confirm"].borderTopColor).not.toBe(proxy["e-cancel-keep"].borderTopColor);
    expect(proxy["k-remove-period"].borderTopColor).not.toBe(proxy["k-save-period"].borderTopColor);
    expect(proxy["a-withdraw"].borderTopColor).not.toBe(proxy["a-save"].borderTopColor);
  }, 60_000);

  it("draws the same when the views' sheets load before their Fern-layout sheets", async () => {
    const sorted = await measure("union-ground", { html: area7Markup });
    expect(await measure("union-ground", { html: area7Markup, styles: area7FirstCss })).toEqual(sorted);
    expectFernSystemB(await measure("union-ground", { html: area7Markup, styles: area7FirstCss }), AREA7_FERN_UNCHANGED, AREA7_FERN_ROLES);
  }, 60_000);
});

// Ledger 1548 (#13767): the Casework desk's forms row
// carries a decorative Review label drawn with the button class (aria-hidden,
// not a control). It keeps the look it had on Main before area 6.
const REVIEW_LABEL_PROXY_BEFORE_AREA_6 = {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(255, 255, 255)","borderTopLeftRadius":"10px","backgroundColor":"rgb(27, 90, 73)","backgroundImage":"none","color":"rgb(255, 255, 255)","fontWeight":"700","textDecorationLine":"none","opacity":"1"};
const reviewMarkup = `<div class="screen cwk-screen cwk-screen--fern" data-fern-steward-tool="steward-forms"><div class="cwk-plane"><section class="cwk-panel"><button class="cwk-row cwk-row--tap cwk-row--review" id="r-row"><span class="cwk-name">Gustavo Santos</span><span class="cwk-btn cwk-btn--green" aria-hidden="true" id="r-label">Review</span></button></section></div></div>`;

describe("the Casework desk's decorative Review label stays a label (ledger 1548)", () => {
  it("draws it as Main drew it before area 6", async () => {
    expect((await measure("union-ground", { html: reviewMarkup }))["r-label"]).toEqual(REVIEW_LABEL_PROXY_BEFORE_AREA_6);
  }, 60_000);
});

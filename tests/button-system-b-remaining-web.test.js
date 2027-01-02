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

// Computed on Main 8df2f2dac3a; retain compact per-control snapshots.
const MAIN = {
  "fern": {
  "c-icon": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(255, 255, 255)",
    "borderTopLeftRadius": "10px",
    "backgroundColor": "rgb(255, 255, 255)",
    "backgroundImage": "none",
    "color": "rgb(14, 64, 52)",
    "fontWeight": "400",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "c-pressed": {
    "borderTopStyle": "none",
    "borderTopWidth": "0px",
    "borderTopColor": "rgb(20, 32, 28)",
    "borderTopLeftRadius": "10px",
    "backgroundColor": "rgb(235, 231, 220)",
    "backgroundImage": "none",
    "color": "rgb(20, 32, 28)",
    "fontWeight": "700",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "c-sort": {
    "borderTopStyle": "none",
    "borderTopWidth": "0px",
    "borderTopColor": "rgb(61, 74, 68)",
    "borderTopLeftRadius": "0px",
    "backgroundColor": "rgba(0, 0, 0, 0)",
    "backgroundImage": "none",
    "color": "rgb(61, 74, 68)",
    "fontWeight": "800",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "c-row": {
    "borderTopStyle": "none",
    "borderTopWidth": "0px",
    "borderTopColor": "rgb(20, 32, 28)",
    "borderTopLeftRadius": "0px",
    "backgroundColor": "rgb(255, 255, 255)",
    "backgroundImage": "none",
    "color": "rgb(20, 32, 28)",
    "fontWeight": "400",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "p-toggle": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(79, 90, 84)",
    "borderTopLeftRadius": "999px",
    "backgroundColor": "rgb(255, 255, 255)",
    "backgroundImage": "none",
    "color": "rgb(20, 32, 28)",
    "fontWeight": "600",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "p-chip": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(79, 90, 84)",
    "borderTopLeftRadius": "999px",
    "backgroundColor": "rgb(11, 51, 41)",
    "backgroundImage": "none",
    "color": "rgb(255, 255, 255)",
    "fontWeight": "650",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "p-link": {
    "borderTopStyle": "none",
    "borderTopWidth": "0px",
    "borderTopColor": "rgb(79, 90, 84)",
    "borderTopLeftRadius": "0px",
    "backgroundColor": "rgba(0, 0, 0, 0)",
    "backgroundImage": "none",
    "color": "rgb(20, 32, 28)",
    "fontWeight": "650",
    "textDecorationLine": "underline",
    "opacity": "1"
  },
  "o-toggle": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(79, 90, 84)",
    "borderTopLeftRadius": "99px",
    "backgroundColor": "rgb(220, 233, 226)",
    "backgroundImage": "none",
    "color": "rgb(27, 110, 73)",
    "fontWeight": "700",
    "textDecorationLine": "none",
    "opacity": "1"
  }
},
  "union-ground": {
    "c-header": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(255, 255, 255)","borderTopLeftRadius":"10px","backgroundColor":"rgb(255, 255, 255)","backgroundImage":"none","color":"rgb(14, 64, 52)","fontWeight":"800","textDecorationLine":"none","opacity":"1"},
    "c-icon": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(255, 255, 255)","borderTopLeftRadius":"10px","backgroundColor":"rgb(255, 255, 255)","backgroundImage":"none","color":"rgb(14, 64, 52)","fontWeight":"400","textDecorationLine":"none","opacity":"1"},
    "c-primary": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(255, 255, 255)","borderTopLeftRadius":"10px","backgroundColor":"rgb(14, 64, 52)","backgroundImage":"none","color":"rgb(255, 255, 255)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "c-soft": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(14, 64, 52)","borderTopLeftRadius":"10px","backgroundColor":"rgb(220, 233, 226)","backgroundImage":"none","color":"rgb(14, 64, 52)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "c-ghost": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(20, 32, 28)","borderTopLeftRadius":"10px","backgroundColor":"rgb(235, 231, 220)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "c-remove-action": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(20, 32, 28)","borderTopLeftRadius":"10px","backgroundColor":"rgb(235, 231, 220)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "c-revoke": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(20, 32, 28)","borderTopLeftRadius":"10px","backgroundColor":"rgb(235, 231, 220)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "c-cancel-bid": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(20, 32, 28)","borderTopLeftRadius":"10px","backgroundColor":"rgb(235, 231, 220)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "c-remove-step": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(20, 32, 28)","borderTopLeftRadius":"10px","backgroundColor":"rgb(235, 231, 220)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "c-held-step": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(222, 221, 215)","borderTopLeftRadius":"10px","backgroundColor":"rgb(235, 231, 220)","backgroundImage":"none","color":"rgb(94, 106, 100)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "c-holiday": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(20, 32, 28)","borderTopLeftRadius":"10px","backgroundColor":"rgb(235, 231, 220)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "c-outline": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(14, 64, 52)","borderTopLeftRadius":"999px","backgroundColor":"rgb(255, 255, 255)","backgroundImage":"none","color":"rgb(14, 64, 52)","fontWeight":"800","textDecorationLine":"none","opacity":"1"},
    "c-list": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"10px","backgroundColor":"rgb(255, 255, 255)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "c-archive": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"10px","backgroundColor":"rgb(255, 255, 255)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "c-signal": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"10px","backgroundColor":"rgba(0, 0, 0, 0)","backgroundImage":"none","color":"rgb(14, 64, 52)","fontWeight":"800","textDecorationLine":"none","opacity":"1"},
    "c-held": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(255, 255, 255)","borderTopLeftRadius":"10px","backgroundColor":"rgb(14, 64, 52)","backgroundImage":"none","color":"rgb(255, 255, 255)","fontWeight":"700","textDecorationLine":"none","opacity":"0.55"},
    "c-busy": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(255, 255, 255)","borderTopLeftRadius":"10px","backgroundColor":"rgb(14, 64, 52)","backgroundImage":"none","color":"rgb(255, 255, 255)","fontWeight":"700","textDecorationLine":"none","opacity":"0.55"},
    "c-pressed": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(20, 32, 28)","borderTopLeftRadius":"10px","backgroundColor":"rgb(235, 231, 220)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "c-sort": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(61, 74, 68)","borderTopLeftRadius":"0px","backgroundColor":"rgba(0, 0, 0, 0)","backgroundImage":"none","color":"rgb(61, 74, 68)","fontWeight":"800","textDecorationLine":"none","opacity":"1"},
    "c-row": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(20, 32, 28)","borderTopLeftRadius":"0px","backgroundColor":"rgb(255, 255, 255)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"400","textDecorationLine":"none","opacity":"1"},
    "c-appt-primary": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"10px","backgroundColor":"rgb(235, 231, 220)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"750","textDecorationLine":"none","opacity":"1"},
    "c-appt-secondary": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"10px","backgroundColor":"rgb(235, 231, 220)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"750","textDecorationLine":"none","opacity":"1"},
    "c-appt-submit": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(14, 64, 52)","borderTopLeftRadius":"10px","backgroundColor":"rgb(14, 64, 52)","backgroundImage":"none","color":"rgb(255, 255, 255)","fontWeight":"750","textDecorationLine":"none","opacity":"1"},
    "c-appt-cancel": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"10px","backgroundColor":"rgb(235, 231, 220)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"750","textDecorationLine":"none","opacity":"1"},
    "p-primary": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"999px","backgroundColor":"rgb(14, 64, 52)","backgroundImage":"none","color":"rgb(255, 255, 255)","fontWeight":"650","textDecorationLine":"none","opacity":"1"},
    "p-secondary": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"999px","backgroundColor":"rgb(255, 255, 255)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"600","textDecorationLine":"none","opacity":"1"},
    "p-remove": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"999px","backgroundColor":"rgb(255, 255, 255)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"600","textDecorationLine":"none","opacity":"1"},
    "p-held": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"999px","backgroundColor":"rgb(14, 64, 52)","backgroundImage":"none","color":"rgb(255, 255, 255)","fontWeight":"650","textDecorationLine":"none","opacity":"0.75"},
    "p-toggle": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"999px","backgroundColor":"rgb(255, 255, 255)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"600","textDecorationLine":"none","opacity":"1"},
    "p-chip": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"999px","backgroundColor":"rgb(11, 51, 41)","backgroundImage":"none","color":"rgb(255, 255, 255)","fontWeight":"650","textDecorationLine":"none","opacity":"1"},
    "p-link": {"borderTopStyle":"none","borderTopWidth":"0px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"0px","backgroundColor":"rgba(0, 0, 0, 0)","backgroundImage":"none","color":"rgb(20, 32, 28)","fontWeight":"650","textDecorationLine":"underline","opacity":"1"},
    "o-primary": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(14, 64, 52)","borderTopLeftRadius":"99px","backgroundColor":"rgb(14, 64, 52)","backgroundImage":"none","color":"rgb(255, 255, 255)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "o-secondary": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"99px","backgroundColor":"rgb(255, 255, 255)","backgroundImage":"none","color":"rgb(13, 36, 30)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "o-withdraw": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"99px","backgroundColor":"rgb(255, 255, 255)","backgroundImage":"none","color":"rgb(13, 36, 30)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "o-held": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(208, 208, 203)","borderTopLeftRadius":"99px","backgroundColor":"rgb(154, 163, 157)","backgroundImage":"none","color":"rgb(102, 113, 107)","fontWeight":"700","textDecorationLine":"none","opacity":"1"},
    "o-toggle": {"borderTopStyle":"solid","borderTopWidth":"1px","borderTopColor":"rgb(79, 90, 84)","borderTopLeftRadius":"99px","backgroundColor":"rgb(220, 233, 226)","backgroundImage":"none","color":"rgb(27, 110, 73)","fontWeight":"700","textDecorationLine":"none","opacity":"1"}
  }
};
const markup = `<div class="screen gq-screen" data-fern-coordinator-tool="settings" data-casework-theme="casefile-control">
<header class="gq-header"><button class="gq-action" id="c-header">Chapter duty</button><button class="gq-hbtn" id="c-icon" aria-label="Assistant">✦</button></header>
<div class="cwk-actions"><button class="cwk-btn cwk-btn--green" id="c-primary">Save</button><button class="cwk-btn cwk-btn--soft" id="c-soft">Add step</button><button class="cwk-btn cwk-btn--ghost" id="c-ghost">Refresh</button><button class="cwk-btn cwk-btn--ghost cwk-btn--destructive case-macros__drop" id="c-remove-action">Remove action</button><button class="cwk-btn cwk-btn--ghost cwk-btn--destructive" id="c-revoke">Revoke</button><button class="cwk-btn cwk-btn--ghost cwk-btn--destructive" id="c-cancel-bid">Cancel bid window</button></div>
<section class="procedure-settings"><div class="procedure-step-actions"><button class="cwk-btn cwk-btn--ghost cwk-btn--destructive" id="c-remove-step">Remove step</button><button class="cwk-btn cwk-btn--ghost" id="c-held-step" disabled>Move step up</button></div><button class="cwk-btn cwk-btn--ghost procedure-holiday__remove cwk-btn--destructive" id="c-holiday" aria-label="Remove holiday">×</button></section>
<button class="outline-pill" id="c-outline">Load more</button><button class="case-list__control case-list__btn" id="c-list">Save view</button><button class="case-list__control case-list__btn case-list__btn--destructive" id="c-archive">Confirm archive</button><button class="cs-button" id="c-signal">Retry</button><button class="cwk-btn cwk-btn--green" id="c-held" disabled>Save</button><button class="cwk-btn cwk-btn--green" id="c-busy" disabled aria-busy="true">Saving</button><button class="cwk-btn cwk-btn--ghost" id="c-pressed" aria-pressed="true">Filter</button><button class="case-list__sort" id="c-sort">Sort</button><button class="case-list__open gq-row__btn" id="c-row">Case name</button>
<section class="chapter-appts"><button class="chapter-appts__reassign" id="c-appt-primary">Reassign</button><button class="chapter-appts__details" id="c-appt-secondary">Details</button><div class="chapter-appts__actions"><button type="submit" id="c-appt-submit">Save</button><button type="button" id="c-appt-cancel">Close</button></div></section>
</div>
<div class="screen pulse" data-pulse-hat="coordinator"><button class="pulse-button pulse-button--primary" id="p-primary">Save chart</button><button class="pulse-button" id="p-secondary">Open details</button><button class="pulse-button pulse-button--destructive" id="p-remove">Remove chart</button><button class="pulse-button pulse-button--primary" id="p-held" disabled>Save chart</button><button class="pulse-button" id="p-toggle" aria-pressed="true">Show table</button><button class="pulse-chip" id="p-chip" aria-pressed="true">Cases</button><button class="pulse-link" id="p-link">Retry</button></div>
<section class="oi-shell" data-mi1-surface="organization-intelligence"><button class="oi-button" id="o-primary">Save</button><button class="oi-button oi-button--secondary" id="o-secondary">Edit</button><button class="oi-button oi-button--secondary oi-button--destructive" id="o-withdraw">Withdraw</button><button class="oi-button" id="o-held" aria-disabled="true">Next page</button><div class="oi-chart-layout"><button class="oi-button oi-button--secondary" id="o-toggle" aria-pressed="true">Show diagram</button></div></section>
`;

const GREEN = "rgb(14, 64, 52)";
const WHITE = "rgb(255, 255, 255)";
const RED = "rgb(144, 61, 38)";
const MAIN_fern_ROLES = {
  "primary": ["c-primary", "c-appt-primary", "c-appt-submit", "p-primary", "o-primary"],
  "secondary": ["c-soft", "c-ghost", "c-outline", "c-list", "c-signal", "c-appt-secondary", "c-appt-cancel", "p-secondary", "o-secondary"],
  "destructive": ["c-remove-action", "c-revoke", "c-cancel-bid", "c-remove-step", "c-holiday", "c-archive", "p-remove", "o-withdraw"],
  "disabled": ["c-held-step", "c-held", "p-held", "o-held"],
  "onDark": ["c-header"],
  "busyPrimary": ["c-busy"],
};
const primary = ["c-primary", "c-appt-primary", "c-appt-submit", "p-primary", "o-primary"];
const secondary = ["c-soft", "c-ghost", "c-outline", "c-list", "c-signal", "c-appt-secondary", "c-appt-cancel", "p-secondary", "o-secondary"];
const destructive = ["c-remove-action", "c-revoke", "c-cancel-bid", "c-remove-step", "c-holiday", "c-archive", "p-remove", "o-withdraw"];
const unchanged = ["c-icon", "c-pressed", "c-sort", "c-row", "p-toggle", "p-chip", "p-link", "o-toggle"];
const newSheets = ["src/views/coordinatorButtons.css", "src/views/pulseButtons.css", "src/views/organizationIntelligenceButtons.css"].map((path) => resolve(path));

describe("System B on the remaining coordinator, Pulse and Organization website controls", () => {
  it("uses System B roles in Fern and preserves other control kinds", async () => {
    expectFernSystemB(await measure("union-ground", { html: markup }), MAIN.fern, MAIN_fern_ROLES);
  }, 60_000);
  it("uses the green primary, white secondary and white primary on the pine header", async () => {
    const proxy = await measure("union-ground", { html: markup });
    for (const id of primary) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", borderTopStyle: "solid", backgroundColor: GREEN, color: WHITE, fontWeight: "600" });
    for (const id of secondary) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", borderTopStyle: "solid", borderTopColor: GREEN, backgroundColor: WHITE, color: GREEN, fontWeight: "600" });
    expect(proxy["c-header"]).toMatchObject({ borderTopLeftRadius: "10px", borderTopStyle: "solid", backgroundColor: WHITE, color: GREEN });
  }, 60_000);
  it("distinguishes removal, cancellation, archiving and withdrawal from the action beside them", async () => {
    const proxy = await measure("union-ground", { html: markup });
    for (const id of destructive) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", borderTopStyle: "solid", borderTopColor: RED, backgroundColor: WHITE, color: RED });
  }, 60_000);
  it("draws the disabled dashed edge without fading, and keeps busy separate", async () => {
    const proxy = await measure("union-ground", { html: markup });
    for (const id of ["c-held-step", "c-held", "p-held", "o-held"]) expect(proxy[id], id).toMatchObject({ borderTopStyle: "dashed", backgroundColor: WHITE, opacity: "1" });
    expect(proxy["c-busy"].borderTopStyle).toBe("solid");
  }, 60_000);
  it("keeps toggles, chips, sorting, row controls and icons as Main draws them", async () => {
    const proxy = await measure("union-ground", { html: markup });
    for (const id of unchanged) expect(proxy[id], id).toEqual(MAIN["union-ground"][id]);
  }, 60_000);
  it("does not depend on sheet load order", async () => {
    const styles = await joinSheets([...globalSheets.map((name) => resolve("src", name)), ...newSheets, ...componentSheets.filter((path) => !newSheets.includes(path))]);
    expect(await measure("union-ground", { html: markup, styles })).toEqual(await measure("union-ground", { html: markup }));
    expectFernSystemB(await measure("union-ground", { html: markup, styles }), MAIN.fern, MAIN_fern_ROLES);
  }, 60_000);
});

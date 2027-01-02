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

const AREA9_FERN_UNCHANGED = {
  "d-icon": {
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
  "d-pressed": {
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
  "d-ftm-icon": {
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
  "d-mo-tab": {
    "borderTopStyle": "solid",
    "borderTopWidth": "1px",
    "borderTopColor": "rgb(14, 64, 52)",
    "borderTopLeftRadius": "99px",
    "backgroundColor": "rgb(14, 64, 52)",
    "backgroundImage": "none",
    "color": "rgb(255, 255, 255)",
    "fontWeight": "800",
    "textDecorationLine": "none",
    "opacity": "1"
  },
  "d-mo-row": {
    "borderTopStyle": "none",
    "borderTopWidth": "0px",
    "borderTopColor": "rgb(20, 32, 28)",
    "borderTopLeftRadius": "0px",
    "backgroundColor": "rgba(0, 0, 0, 0)",
    "backgroundImage": "none",
    "color": "rgb(20, 32, 28)",
    "fontWeight": "800",
    "textDecorationLine": "none",
    "opacity": "1"
  }
};
const AREA9_FERN_ROLES = {
  "primary": [
    "d-go",
    "d-ftm-primary",
    "d-cwk-go",
    "d-appt-reassign",
    "d-appt-submit",
    "d-mo-primary",
    "i-go",
    "r-primary"
  ],
  "secondary": [
    "d-plain",
    "d-cancel",
    "d-ftm-quiet",
    "d-ftm-deactivate",
    "d-cwk-ghost",
    "d-appt-details",
    "d-appt-close",
    "d-mo-secondary",
    "i-plain",
    "r-refresh",
    "r-plain",
    "r-access-save",
    "r-access-cancel"
  ],
  "destructive": [
    "d-danger",
    "d-revoke",
    "d-clear",
    "d-ftm-danger",
    "d-ftm-danger-quiet",
    "d-cwk-release",
    "d-mo-destructive",
    "i-revoke",
    "r-danger"
  ],
  "disabled": [
    "d-held",
    "d-mo-held",
    "r-held"
  ]
};
const area9Markup = `<div class="screen xus-plane" data-fern-admin-tool="access"><div class="xus-btnrow"><button class="xus-btn xus-btn--go" id="d-go">Send invitation</button><button class="xus-btn" id="d-plain">Resend</button><button class="xus-btn xus-btn--danger" id="d-danger">Revoke invitation</button><button class="xus-btn xus-btn--go xus-btn--destructive" id="d-revoke">Revoke</button><button class="xus-btn" id="d-cancel">Cancel</button><button class="xus-btn xus-btn--destructive" id="d-clear">Clear title</button><button class="xus-btn xus-btn--go" id="d-held" disabled>Save</button><button class="xus-btn xus-btn--icon" id="d-icon" aria-label="Close">×</button><button class="xus-btn" aria-pressed="true" id="d-pressed">Active</button></div><div class="ftm-card__actions"><button class="ftm-btn ftm-btn--primary" id="d-ftm-primary">Save template</button><button class="ftm-btn ftm-btn--quiet" id="d-ftm-quiet">Edit</button><button class="ftm-btn ftm-btn--quiet" id="d-ftm-deactivate">Deactivate</button><button class="ftm-btn ftm-btn--danger" id="d-ftm-danger">Delete</button><button class="ftm-btn ftm-btn--danger-quiet" id="d-ftm-danger-quiet">Remove field</button><button class="ftm-icon-btn" id="d-ftm-icon" aria-label="Move up">↑</button></div><div class="cwk-actions"><button class="cwk-btn cwk-btn--green" id="d-cwk-go">Place hold</button><button class="cwk-btn cwk-btn--ghost" id="d-cwk-ghost">Cancel</button><button class="cwk-btn cwk-btn--green cwk-btn--destructive" id="d-cwk-release">Release hold</button></div><section class="chapter-appts"><button class="chapter-appts__reassign" type="button" id="d-appt-reassign">Reassign</button><button class="chapter-appts__details" type="button" id="d-appt-details">Details</button><div class="chapter-appts__actions"><button type="button" id="d-appt-close">Close</button><button type="submit" id="d-appt-submit">Save</button></div></section><div class="member-operations"><div class="member-operations-tabs"><button aria-pressed="true" id="d-mo-tab">Directory</button></div><div class="member-operations-actions"><button type="submit" id="d-mo-primary">Save</button><button type="button" class="member-operations-secondary" id="d-mo-secondary">Cancel</button><button type="button" class="member-operations-destructive" id="d-mo-destructive">Remove member</button><button type="submit" id="d-mo-held" disabled>Import</button></div><div class="member-operations-row"><button class="member-operations-row__main" id="d-mo-row">Ana Ruiz</button></div></div></div><div class="screen fern-operations-tool" data-mi1-surface="integrations"><div class="xus-btnrow"><button class="xus-btn xus-btn--go" id="i-go">Connect</button><button class="xus-btn" id="i-plain">Rotate</button><button class="xus-btn xus-btn--destructive" id="i-revoke">Revoke</button></div></div><div class="hub2"><div class="institutional"><div class="institutional-head"><button class="institutional-refresh" id="r-refresh">Refresh</button></div><div class="institutional-actions"><button class="institutional-primary" id="r-primary">Publish</button><button class="institutional-danger" id="r-danger">Archive minutes</button><button type="button" id="r-plain">Cancel</button><button class="institutional-primary" id="r-held" disabled>Publish</button></div></div><section class="institutional-section chapter-access"><div class="institutional-actions"><button type="submit" id="r-access-save">Save</button><button type="button" id="r-access-cancel">Cancel</button></div></section></div>`;
// Each sheet can load before its view's Fern-layout sheet in a build.
const area9Sheets = ["src/views/adminButtons.css", "src/views/integrationsButtons.css", "src/features/institutionalRecords/chapterOfficeButtons.css"].map((path) => resolve(path));
const area9FirstCss = await joinSheets([...globalSheets.map((name) => resolve("src", name)), ...area9Sheets, ...componentSheets.filter((path) => !area9Sheets.includes(path))]);

const GREEN = "rgb(14, 64, 52)";
const WHITE = "rgb(255, 255, 255)";
const RED = "rgb(144, 61, 38)";

describe("button system B on Admin, Integrations and the chapter office (area 9)", () => {
  it("draws every button in this edition's colors and System B roles", async () => {
    expectFernSystemB(await measure("union-ground", { html: area9Markup }), AREA9_FERN_UNCHANGED, AREA9_FERN_ROLES);
  }, 60_000);

  it("draws them as System B and keeps toggles, icons and row buttons", async () => {
    const proxy = await measure("union-ground", { html: area9Markup });
    for (const id of ["d-go", "d-ftm-primary", "d-cwk-go", "d-appt-reassign", "d-appt-submit", "d-mo-primary", "i-go", "r-primary"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", borderTopStyle: "solid", backgroundColor: GREEN, color: WHITE, fontWeight: "600" });
    for (const id of ["d-plain", "d-cancel", "d-ftm-quiet", "d-ftm-deactivate", "d-cwk-ghost", "d-appt-details", "d-appt-close", "d-mo-secondary", "i-plain", "r-refresh", "r-plain", "r-access-save", "r-access-cancel"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: WHITE, borderTopStyle: "solid", borderTopColor: GREEN, color: GREEN });
    for (const id of ["d-held", "d-mo-held", "r-held"]) expect(proxy[id], id).toMatchObject({ borderTopStyle: "dashed", backgroundColor: WHITE, opacity: "1" });
    // As Proxy drew them on Main.
    for (const id of ["d-icon", "d-pressed"]) expect(proxy[id], id).toMatchObject({ backgroundColor: "rgb(235, 231, 220)", fontWeight: "700" });
    expect(proxy["d-ftm-icon"].fontWeight).toBe("800");
    expect(proxy["d-mo-tab"].borderTopLeftRadius).toBe("99px");
    expect(proxy["d-mo-row"]).toMatchObject({ borderTopStyle: "none", backgroundColor: "rgba(0, 0, 0, 0)" });
  }, 60_000);

  // Red on Main: revoking an invitation, deleting a template, removing a field,
  // removing a member and archiving minutes. Drawn like the step beside them on
  // Main: revoking access, clearing a title, releasing a legal hold and
  // revoking an integration key. A button that only opens the confirm (Deactivate
  // a template, whose confirm was red on Main) stays the secondary (ledger 1568).
  it("draws each step that removes, revokes, deactivates or clears as the red-edged destructive kind, unlike the step beside it", async () => {
    const proxy = await measure("union-ground", { html: area9Markup });
    for (const id of ["d-danger", "d-revoke", "d-clear", "d-ftm-danger", "d-ftm-danger-quiet", "d-cwk-release", "d-mo-destructive", "i-revoke", "r-danger"]) {
      expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: WHITE, borderTopStyle: "solid", borderTopColor: RED, color: RED });
    }
    expect(proxy["d-revoke"].borderTopColor).not.toBe(proxy["d-cancel"].borderTopColor);
    expect(proxy["i-revoke"].borderTopColor).not.toBe(proxy["i-plain"].borderTopColor);
  }, 60_000);

  it("draws the same when the new sheets load before their Fern-layout sheets", async () => {
    const sorted = await measure("union-ground", { html: area9Markup });
    expect(await measure("union-ground", { html: area9Markup, styles: area9FirstCss })).toEqual(sorted);
    expectFernSystemB(await measure("union-ground", { html: area9Markup, styles: area9FirstCss }), AREA9_FERN_UNCHANGED, AREA9_FERN_ROLES);
  }, 60_000);
});

// Ledger 1560 (#13785): in the Organize hub, archiving
// a space, a document or a record and removing a private space's member are
// the destructive kind. Fern is pinned to Main at d79d805d7c7: the member's
// button carries only the destructive class, which has no rule in Fern.
const HUB_FERN_UNCHANGED = {};
const HUB_FERN_ROLES = {
  "secondary": ["h-save"],
  "destructive": ["h-archive", "h-remove-member"],
};
const hubMarkup = `<div class="hub2 ug-rec-hub"><form class="stack-form"><button type="button" class="outline-pill" id="h-save">Save</button><button type="button" class="outline-pill outline-pill--destructive" id="h-archive">Archive</button></form><div class="stack-form"><div><span>Ana Ruiz · Member</span><button type="button" class="hub2-btn--destructive" id="h-remove-member">Remove member</button></div></div></div>`;

describe("the Organize hub's archive and remove-member steps are the destructive kind (ledger 1560)", () => {
  it("uses the selected System B in Fern", async () => {
    expectFernSystemB(await measure("union-ground", { html: hubMarkup }), HUB_FERN_UNCHANGED, HUB_FERN_ROLES);
  }, 60_000);

  it("draws them red-edged, unlike Save beside them", async () => {
    const proxy = await measure("union-ground", { html: hubMarkup });
    for (const id of ["h-archive", "h-remove-member"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: WHITE, borderTopStyle: "solid", borderTopColor: RED, color: RED });
    expect(proxy["h-save"]).toMatchObject({ borderTopColor: GREEN, color: GREEN });
  }, 60_000);
});

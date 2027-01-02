import { expectFernSystemB } from "./helpers/fern-system-b.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "@playwright/test";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// Record #13874: System B roles and 10px shape.
// Every stylesheet is loaded; unchanged chips, rows and toggles stay pinned
// to their previously measured values. Action roles use this edition's colors.
const FERN_UNCHANGED = {};
const FERN_ROLES = {
  "primary": ["button-primary", "dialog-primary", "guide-primary"],
  "secondary": ["confirm-cancel", "button-secondary", "dialog-secondary", "toggle", "guide-line", "guide-quiet"],
  "destructive": ["confirm-destructive", "button-destructive"],
  "disabled": ["confirm-held", "button-disabled", "blocked"],
  "tertiary": ["button-text"],
  "reason": ["reason"],
};

const globalSheets = ["sg-tokens.css", "styles.css", "coordinator-theme.css", "motion.css", "popups.css"];
async function cssFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map((entry) => entry.isDirectory()
    ? cssFiles(join(dir, entry.name)) : entry.name.endsWith(".css") ? [join(dir, entry.name)] : []))).flat();
}
const componentSheets = (await cssFiles(resolve("src"))).sort().filter((path) => !globalSheets.some((name) => path === resolve("src", name)));
const css = (await Promise.all([...globalSheets.map((name) => resolve("src", name)), ...componentSheets].map((path) => readFile(path, "utf8"))))
  .join("\n").replace(/url\("\/assets\/[^"()]+\.woff2"\)/g, "none");

const markup = `
  <div class="confirm-action__actions"><button class="dialog-secondary" id="confirm-cancel">Cancel</button><button class="dialog-primary dialog-primary--destructive" id="confirm-destructive">Remove Steward</button><button class="dialog-primary" id="confirm-held" disabled>Close request</button></div>
  <button class="sg-button sg-button--primary sg-button--default" id="button-primary">Save</button>
  <button class="sg-button sg-button--primary sg-button--default" id="button-disabled" disabled>Save</button>
  <button class="sg-button sg-button--text sg-button--default" id="button-text">Linked action</button>
  <button class="sg-button sg-button--secondary sg-button--small" id="button-secondary">Secondary</button>
  <button class="sg-button sg-button--destructive sg-button--small" id="button-destructive">Delete</button>
  <button class="dialog-primary" id="dialog-primary">Continue</button>
  <button class="dialog-secondary" id="dialog-secondary">Back</button>
  <button class="coord-button" id="blocked" data-busy-control="" data-blocked-reason="" aria-disabled="true">Send</button><span class="busy-reason" id="reason">Add a subject first.</span>
  <aside class="page-explainer"><button class="page-explainer__toggle" id="toggle" aria-expanded="false">Tools on this page · 5</button></aside>
  <div class="guide-line"><span></span><p>Open the Cases hub</p><button id="guide-line">Open</button></div>
  <div class="member-guide-card__actions"><button class="member-guide-card__primary" id="guide-primary">See what's next</button><button class="member-guide-card__quiet" id="guide-quiet">Later</button></div>`;
const keys = ["borderTopStyle", "borderTopWidth", "borderTopColor", "borderTopLeftRadius", "backgroundColor", "backgroundImage", "color", "fontWeight", "textDecorationLine", "opacity"];

let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

// Chromium reports a 1.5px edge as 1px here, so edges are checked by style and colour.
async function measure(theme, { html = markup, fernLayout = false, styles = css } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  try {
    await page.route("**/*", (route) => route.abort());
    await page.setContent(`<!doctype html><html><body><div class="sg-app" data-workspace-theme="${theme}"${fernLayout ? ' data-fern-layout=""' : ""}><main>${html}</main></div></body></html>`);
    await page.addStyleTag({ content: styles });
    return await page.evaluate((names) => Object.fromEntries([...document.querySelectorAll("[id]")].map((element) => {
      const style = getComputedStyle(element);
      return [element.id, Object.fromEntries(names.map((name) => [name, style[name]]))];
    })), keys);
  } finally { await page.close(); }
}

describe("button system B", () => {
  it("draws every touched button in this edition's colors and System B roles", async () => {
    expectFernSystemB(await measure("union-ground"), FERN_UNCHANGED, FERN_ROLES);
  }, 60_000);

  it("draws the same buttons as System B", async () => {
    const proxy = await measure("union-ground");
    expect(proxy["confirm-destructive"]).toMatchObject({ borderTopStyle: "solid", borderTopColor: "rgb(144, 61, 38)", backgroundColor: "rgb(255, 255, 255)", borderTopLeftRadius: "10px" });
    for (const id of ["button-disabled", "confirm-held", "blocked"]) expect(proxy[id], id).toMatchObject({ borderTopStyle: "dashed", backgroundColor: "rgb(255, 255, 255)", opacity: "1" });
    for (const id of ["toggle", "guide-line", "guide-quiet", "confirm-cancel", "button-secondary"]) expect(proxy[id], id).toMatchObject({ borderTopStyle: "solid", borderTopColor: "rgb(14, 64, 52)", backgroundColor: "rgb(255, 255, 255)", borderTopLeftRadius: "10px" });
    expect(proxy["button-text"].textDecorationLine).toBe("underline");
    expect(proxy["button-primary"]).toMatchObject({ backgroundColor: "rgb(14, 64, 52)", fontWeight: "600", borderTopLeftRadius: "10px" });
  }, 60_000);
});

const MEMBER_FERN_UNCHANGED = {
  "m-inbox-chip": {"borderTopStyle": "solid", "borderTopWidth": "1px", "borderTopColor": "rgb(79, 90, 84)", "borderTopLeftRadius": "999px", "backgroundColor": "rgb(220, 233, 226)", "backgroundImage": "none", "color": "rgb(14, 64, 52)", "fontWeight": "700", "textDecorationLine": "none", "opacity": "1"},
  "m-lc-withdraw": {"borderTopStyle": "solid", "borderTopWidth": "1px", "borderTopColor": "rgb(144, 61, 38)", "borderTopLeftRadius": "10px", "backgroundColor": "rgb(255, 255, 255)", "backgroundImage": "none", "color": "rgb(144, 61, 38)", "fontWeight": "800", "textDecorationLine": "none", "opacity": "1"},
};
const MEMBER_FERN_ROLES = {
  "primary": ["m-takeover-open", "m-voting-green", "m-ballot-primary", "m-forms-primary", "m-cases-new", "m-inbox-primary", "m-events-green", "m-lc", "m-home-card-primary"],
  "secondary": ["m-takeover-read", "m-home-retry", "m-voting-gold", "m-ballot", "m-forms-ghost", "m-forms-decline", "m-forms-decline-2", "m-support", "m-inbox", "m-connected", "m-events-soft", "m-rewards-claim", "m-rewards-hint", "m-lc-quiet", "m-home-card", "m-appt-keep"],
  "destructive": ["m-appt-cancel", "m-forms-discard", "m-forms-withdraw", "m-events-turnoff"],
  "disabled": ["m-forms-held"],
  "onDark": ["m-events-rsvp", "m-appt-request"],
  "secondaryOnDark": ["m-events-onhero"],
};
// The staff Learning editor's Withdraw, outside the member Learning card, as
// Main draws it: area 4 does not reach it.
const STAFF_LEARNING_WITHDRAW_AS_ON_MAIN = {"borderTopStyle": "solid", "borderTopWidth": "1px", "borderTopColor": "rgb(144, 61, 38)", "borderTopLeftRadius": "10px", "backgroundColor": "rgb(255, 255, 255)", "backgroundImage": "none", "color": "rgb(144, 61, 38)", "fontWeight": "800", "textDecorationLine": "none", "opacity": "1"};
const memberMarkup = `
<div class="home"><button class="home-takeover__open" id="m-takeover-open">Open conversation</button><button class="home-takeover__read" id="m-takeover-read">Mark read</button><button class="outline-pill" id="m-home-retry">Try again</button></div>
<button class="voting-btn voting-btn--green" id="m-voting-green">Submit for review</button><button class="voting-btn voting-btn--gold" id="m-voting-gold">Message a steward</button>
<button class="fern-ballot__button fern-ballot__button--primary" id="m-ballot-primary">Review &amp; submit</button><button class="fern-ballot__button" id="m-ballot">Read the full summary</button>
<div class="mforms-body"><button class="mforms-btn mforms-btn--primary" id="m-forms-primary">Resume draft</button><button class="mforms-btn mforms-btn--ghost" id="m-forms-ghost">Discard draft</button><button class="outline-pill" id="m-forms-decline">Decline</button><button class="mforms-btn mforms-btn--primary" id="m-forms-held" disabled>Submit</button></div>
<button class="mcases-ph__new" id="m-cases-new">+ Start a new case</button>
<section class="member-support-desk"><button class="member-support-button member-support-button--secondary" id="m-support">Try again</button></section>
<button class="inbox-head__action inbox-head__action--primary" id="m-inbox-primary">Message your steward</button><button class="inbox-head__action" id="m-inbox">Contacts</button><button class="inbox-quick__chip" id="m-inbox-chip">Thanks!</button>
<div class="connected-actions"><button class="connected-actions__trigger" id="m-connected">Actions</button></div>
<div class="mevents-hero"><button class="mevents-btn mevents-btn--gold" id="m-events-rsvp">RSVP</button><button class="mevents-btn mevents-btn--onhero" id="m-events-onhero">Add to calendar</button></div><button class="mevents-btn mevents-btn--green" id="m-events-green">Get live calendar link</button><button class="mevents-btn mevents-btn--soft" id="m-events-soft">Download</button>
<div class="mappt"><div class="mappt-ph"><button class="mappt-btn mappt-btn--gold" id="m-appt-request">Request an appointment</button></div></div>
<button class="rewards-item__claim" id="m-rewards-claim">Request reward</button><button class="rewards-hint__btn" id="m-rewards-hint">Got it</button>
<section class="home-card lc-home"><button class="lc-button" id="m-lc">Next</button><button class="lc-button lc-button--quiet" id="m-lc-quiet">Read more</button></section><button class="lc-button lc-button--danger" id="m-lc-withdraw">Withdraw</button>
<div class="fern-home-card"><button class="fern-home-pill fern-home-pill--primary" id="m-home-card-primary">Read announcement</button><button class="fern-home-pill" id="m-home-card">Open case</button></div>
<div class="mappt"><button class="mappt-btn mappt-btn--ghost" id="m-appt-keep">Keep</button><button class="mappt-btn mappt-btn--warn" id="m-appt-cancel">Yes, cancel</button></div>
<div class="mforms-body"><button class="mforms-btn mforms-btn--primary mforms-btn--destructive" id="m-forms-discard">Discard</button><button class="outline-pill mforms-cosign-action" id="m-forms-withdraw">Withdraw</button><button class="outline-pill" id="m-forms-decline-2">Decline</button></div>
<button class="mevents-btn mevents-btn--soft mevents-btn--destructive" id="m-events-turnoff">Turn off the link</button>`;

describe("button system B on the member pages (area 4)", () => {
  it("draws every member-page button in this edition's colors and System B roles", async () => {
    expectFernSystemB(await measure("union-ground", { html: memberMarkup, fernLayout: true }), MEMBER_FERN_UNCHANGED, MEMBER_FERN_ROLES);
  }, 60_000);

  it("draws the member-page buttons as System B, the dark headers by the dark-band rule, and keeps the chip a pill", async () => {
    const proxy = await measure("union-ground", { html: memberMarkup, fernLayout: true });
    const primaries = ["m-takeover-open", "m-voting-green", "m-ballot-primary", "m-forms-primary", "m-cases-new", "m-inbox-primary", "m-events-green", "m-lc", "m-home-card-primary"];
    const secondaries = ["m-takeover-read", "m-home-retry", "m-voting-gold", "m-ballot", "m-forms-ghost", "m-forms-decline", "m-forms-decline-2", "m-support", "m-inbox", "m-connected", "m-events-soft", "m-rewards-claim", "m-rewards-hint", "m-lc-quiet", "m-home-card", "m-appt-keep"];
    for (const id of primaries) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(14, 64, 52)", color: "rgb(255, 255, 255)" });
    for (const id of secondaries) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", borderTopStyle: "solid", borderTopColor: "rgb(14, 64, 52)", color: "rgb(14, 64, 52)" });
    expect(proxy["m-forms-held"]).toMatchObject({ borderTopStyle: "dashed", backgroundColor: "rgb(255, 255, 255)" });
    for (const id of ["m-events-rsvp", "m-appt-request"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", color: "rgb(14, 64, 52)" });
    expect(proxy["m-events-onhero"]).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgba(0, 0, 0, 0)", borderTopColor: "rgb(255, 255, 255)", color: "rgb(255, 255, 255)" });
    expect(proxy["m-inbox-chip"].borderTopLeftRadius).toBe("999px");
  }, 60_000);

  // A step that removes or revokes keeps a
  // warning look. Each of these was once the green secondary.
  it("draws each step that removes or revokes as the red-edged destructive kind, unlike the step beside it", async () => {
    const proxy = await measure("union-ground", { html: memberMarkup, fernLayout: true });
    for (const id of ["m-appt-cancel", "m-forms-discard", "m-forms-withdraw", "m-events-turnoff"]) {
      expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", borderTopStyle: "solid", borderTopColor: "rgb(144, 61, 38)", color: "rgb(144, 61, 38)" });
    }
    expect(proxy["m-appt-cancel"].borderTopColor).not.toBe(proxy["m-appt-keep"].borderTopColor);
    expect(proxy["m-forms-withdraw"].borderTopColor).not.toBe(proxy["m-forms-decline-2"].borderTopColor);
  }, 60_000);

  it("leaves the staff Learning editor's buttons as Main draws them (area 4 reaches the member Learning card only)", async () => {
    const proxy = await measure("union-ground", { html: memberMarkup, fernLayout: true });
    expect(proxy["m-lc-withdraw"]).toEqual(STAFF_LEARNING_WITHDRAW_AS_ON_MAIN);
  }, 60_000);
});

// Record #13528 area 5: member Settings and Account, pinned to Main in Fern.
const SETTINGS_FERN_UNCHANGED = {
};
const SETTINGS_FERN_ROLES = {
  "primary": ["s-export"],
  "secondary": ["s-edit-profile", "s-signout-cancel"],
  "destructive": ["s-signout", "s-delete", "s-signout-confirm", "s-delete-confirm"],
  "onDark": ["s-cta"],
};
const settingsMarkup = `
<div class="screen morehub fern-settings"><button class="morehub-card-btn" id="s-edit-profile">Edit profile</button><section class="morehub-cta"><strong>Not sure where to start?</strong><button id="s-cta">Message a steward</button></section></div>
<div class="setin-session"><div class="setin-row setin-session-row"><button class="setin-session-action" id="s-signout">Sign out</button></div><div class="setin-session-confirm"><div class="setin-actions"><button class="dialog-primary dialog-primary--destructive" id="s-signout-confirm">Confirm device sign-out</button><button class="dialog-secondary" id="s-signout-cancel">Cancel</button></div></div></div>
<div class="hub2"><div class="hub2-lifecycle"><article class="hub2-lifecycle__card"><button class="hub2-btn hub2-btn--primary" id="s-export">Download my data</button></article><article class="hub2-lifecycle__card hub2-lifecycle__card--danger"><button class="hub2-btn hub2-btn--danger" id="s-delete">Delete my account</button></article></div></div>
<button class="dialog-primary dialog-primary--destructive hub2-lifecycle__delete-confirm" id="s-delete-confirm">Permanently delete my account</button>`;

describe("button system B on member Settings and Account (area 5)", () => {
  it("draws every Settings and Account button in this edition's colors and System B roles", async () => {
    expectFernSystemB(await measure("union-ground", { html: settingsMarkup, fernLayout: true }), SETTINGS_FERN_UNCHANGED, SETTINGS_FERN_ROLES);
  }, 60_000);

  it("draws them as System B, keeps every warning look Main had, and the dark card's button white", async () => {
    const proxy = await measure("union-ground", { html: settingsMarkup, fernLayout: true });
    expect(proxy["s-export"]).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(14, 64, 52)", color: "rgb(255, 255, 255)" });
    for (const id of ["s-edit-profile", "s-signout-cancel"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", borderTopStyle: "solid", borderTopColor: "rgb(14, 64, 52)", color: "rgb(14, 64, 52)" });
    // A device's Sign out was red on Main; it and Delete my account, and the
    // confirms that sign out or delete, are the red-edged destructive kind.
    for (const id of ["s-signout", "s-delete", "s-signout-confirm", "s-delete-confirm"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", borderTopStyle: "solid", borderTopColor: "rgb(144, 61, 38)", color: "rgb(144, 61, 38)" });
    expect(proxy["s-cta"]).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", color: "rgb(14, 64, 52)" });
  }, 60_000);
});

// Record #13528 area 6: the Casework desk (every steward section, Email intake
// and Member requests, with the dialogs it opens), pinned to Main at
// 88b7bfa2e01 in Fern. The rules are in the desk's own sheet,
// src/views/stewardDeskButtons.css, so the eager sheet does not grow.
const DESK_FERN_UNCHANGED = {
  "c-chip-on": {"borderTopStyle": "none", "borderTopWidth": "0px", "borderTopColor": "rgb(255, 255, 255)", "borderTopLeftRadius": "99px", "backgroundColor": "rgb(11, 51, 41)", "backgroundImage": "none", "color": "rgb(255, 255, 255)", "fontWeight": "700", "textDecorationLine": "none", "opacity": "1"},
  "c-chip": {"borderTopStyle": "none", "borderTopWidth": "0px", "borderTopColor": "rgb(20, 32, 28)", "borderTopLeftRadius": "99px", "backgroundColor": "rgb(235, 231, 220)", "backgroundImage": "none", "color": "rgb(20, 32, 28)", "fontWeight": "700", "textDecorationLine": "none", "opacity": "1"},
  "c-sort": {"borderTopStyle": "none", "borderTopWidth": "0px", "borderTopColor": "rgba(0, 0, 0, 0)", "borderTopLeftRadius": "99px", "backgroundColor": "rgba(0, 0, 0, 0)", "backgroundImage": "none", "color": "rgb(20, 32, 28)", "fontWeight": "600", "textDecorationLine": "none", "opacity": "1"},
};
const DESK_FERN_ROLES = {
  "primary": ["c-green", "c-wide"],
  "secondary": ["c-soft", "c-ghost", "c-appt-propose", "c-restrict", "c-release-cancel", "c-dialog-soft", "c-dialog-ghost"],
  "destructive": ["c-appt-cancel", "c-revoke", "c-unrestrict", "c-release"],
  "disabled": ["c-held", "c-held-green"],
  "onDark": ["c-strip", "c-gold"],
};
// A build can load the desk's sheet before the Fern layout's
// fern-steward-tools.css (both come with the desk's chunk); the desk's rules
// must win in either order.
const deskSheet = resolve("src/views/stewardDeskButtons.css");
const deskFirstCss = (await Promise.all([...globalSheets.map((name) => resolve("src", name)), deskSheet, ...componentSheets.filter((path) => path !== deskSheet)].map((path) => readFile(path, "utf8"))))
  .join("\n").replace(/url\("\/assets\/[^"()]+\.woff2"\)/g, "none");
const deskMarkup = `
<div class="screen cwk-screen cwk-screen--fern" data-fern-steward-tool="steward-requests"><header class="phead sg-page-header"><div class="phead__actions"><button class="cwk-btn cwk-btn--green cwk-btn--strip" id="c-strip"><span class="cwk-btn__label">Chapter duty</span></button></div></header><div class="cwk-plane"><div class="cwk-toolbar"><button class="cwk-btn cwk-btn--green" aria-pressed="true" id="c-chip-on">All</button><button class="cwk-btn cwk-btn--ghost" aria-pressed="false" id="c-chip">Open</button><button class="cwk-btn cwk-btn--ghost cwk-toolbar__sort" id="c-sort">Newest first</button></div><section class="cwk-panel"><div class="cwk-actions"><button class="cwk-btn cwk-btn--soft" id="c-soft">Acknowledge</button><button class="cwk-btn cwk-btn--ghost" id="c-ghost">Close</button><button class="cwk-btn cwk-btn--green" id="c-green">Place hold</button><button class="cwk-btn cwk-btn--ghost" id="c-held" disabled>Edit step</button><button class="cwk-btn cwk-btn--green" id="c-held-green" aria-disabled="true">Approve</button></div><button class="cwk-btn cwk-btn--green cwk-btn--wide" id="c-wide">Check in member</button><div class="cwk-actions"><button class="cwk-btn cwk-btn--soft" id="c-appt-propose">Propose a time</button><button class="cwk-btn cwk-btn--ghost cwk-btn--destructive" id="c-appt-cancel">Cancel</button></div><p>Ana Ruiz<button class="cwk-btn cwk-btn--ghost cwk-btn--destructive" id="c-revoke">Revoke</button></p><button class="cwk-btn cwk-btn--soft cwk-btn--destructive" id="c-unrestrict">Remove restriction</button><button class="cwk-btn cwk-btn--soft" id="c-restrict">Restrict case</button><div class="cwk-actions"><button class="cwk-btn cwk-btn--green cwk-btn--destructive" id="c-release">Release hold</button><button class="cwk-btn cwk-btn--ghost" id="c-release-cancel">Cancel</button></div><div class="cwk-compass"><button class="cwk-btn cwk-btn--gold cwk-btn--wide cwk-compass__cta" id="c-gold">Open Compass</button></div></section><section class="app-dialog sg-detail-surface app-dialog--detail" role="dialog"><div class="app-dialog__body"><section class="detail-record"><div class="detail-record__actions"><button class="cwk-btn cwk-btn--soft" id="c-dialog-soft">Acknowledge</button><button class="cwk-btn cwk-btn--ghost" id="c-dialog-ghost">Close request</button></div></section></div></section></div></div>`;

describe("button system B on the Casework desk (area 6)", () => {
  it("draws every desk button in this edition's colors and System B roles", async () => {
    expectFernSystemB(await measure("union-ground", { html: deskMarkup, fernLayout: true }), DESK_FERN_UNCHANGED, DESK_FERN_ROLES);
  }, 60_000);

  it("draws the desk's actions as System B, keeps the chips and sort looks, and the dark bands' buttons white", async () => {
    const proxy = await measure("union-ground", { html: deskMarkup, fernLayout: true });
    for (const id of ["c-green", "c-wide"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", borderTopStyle: "solid", backgroundColor: "rgb(14, 64, 52)", color: "rgb(255, 255, 255)", fontWeight: "600" });
    for (const id of ["c-soft", "c-ghost", "c-appt-propose", "c-restrict", "c-release-cancel", "c-dialog-soft", "c-dialog-ghost"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", borderTopStyle: "solid", borderTopColor: "rgb(14, 64, 52)", color: "rgb(14, 64, 52)" });
    for (const id of ["c-held", "c-held-green"]) expect(proxy[id], id).toMatchObject({ borderTopStyle: "dashed", backgroundColor: "rgb(255, 255, 255)", opacity: "1" });
    expect(proxy["c-strip"]).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", borderTopColor: "rgb(255, 255, 255)", color: "rgb(14, 64, 52)" });
    // As Proxy draws them on Main: the filter chips stay pills and the sort stays a bare toggle.
    for (const id of ["c-chip-on", "c-chip", "c-sort"]) expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "99px", borderTopStyle: "none" });
    expect(proxy["c-sort"].backgroundColor).toBe("rgba(0, 0, 0, 0)");
    // Area 10: the Compass card is a dark band, so Open Compass is its white primary, not gold.
    expect(proxy["c-gold"]).toMatchObject({ borderTopStyle: "solid", borderTopColor: "rgb(255, 255, 255)", backgroundColor: "rgb(255, 255, 255)", color: "rgb(14, 64, 52)" });
  }, 60_000);

  it("draws the desk the same when its sheet loads before the Fern layout's sheet", async () => {
    const sorted = await measure("union-ground", { html: deskMarkup, fernLayout: true });
    expect(await measure("union-ground", { html: deskMarkup, fernLayout: true, styles: deskFirstCss })).toEqual(sorted);
    expectFernSystemB(await measure("union-ground", { html: deskMarkup, fernLayout: true, styles: deskFirstCss }), DESK_FERN_UNCHANGED, DESK_FERN_ROLES);
  }, 60_000);

  // A step that removes or revokes: cancelling an appointment, revoking a
  // person's case access, removing a case's restriction and releasing a legal
  // hold. Main drew them as the step beside them.
  it("draws each step that removes or revokes as the red-edged destructive kind, unlike the step beside it", async () => {
    const proxy = await measure("union-ground", { html: deskMarkup, fernLayout: true });
    for (const id of ["c-appt-cancel", "c-revoke", "c-unrestrict", "c-release"]) {
      expect(proxy[id], id).toMatchObject({ borderTopLeftRadius: "10px", backgroundColor: "rgb(255, 255, 255)", borderTopStyle: "solid", borderTopColor: "rgb(144, 61, 38)", color: "rgb(144, 61, 38)" });
    }
    expect(proxy["c-unrestrict"].borderTopColor).not.toBe(proxy["c-restrict"].borderTopColor);
    expect(proxy["c-release"].borderTopColor).not.toBe(proxy["c-release-cancel"].borderTopColor);
  }, 60_000);
});

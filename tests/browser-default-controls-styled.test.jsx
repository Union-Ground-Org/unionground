// UX-UNIONGROUND-BROWSER-DEFAULT-CONTROLS-LEFT-UNSTYLED-20261122 (#9559), first
// unit. On the demo the classic shell drew every disclosure with the browser's
// black triangle (Admin, Settings and Advisor "Choose a section to see its
// pages" rows, S-J, B-30, B-52; Be heard's "Customize Compass home", B-14;
// Forms' "Read submitted form", B-12), a flex summary with no marker at all
// read as a heading (Feature switches "Safe to turn off for a small local",
// A-14), and a link with no class of its own was the browser's blue
// rgb(0, 0, 238) (Member directory, A-10). The real cascade runs in Chromium,
// since jsdom computes neither ::after nor the browser's link colour.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspaceOverview, WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { AdminSecurityConfiguration } from "../src/components/AdminSecurityConfiguration.jsx";
import { DeskPageLink } from "../src/components/AdminCommandCenter.jsx";
import { AdministrativeEvidencePanel } from "../src/components/AdministrativeEvidencePanel.jsx";

const CSS_FILES = ["sg-tokens.css", "styles.css", "components/workspacePages.css", "components/routedTabs.css", "features/engagement/engagement.css"];
const css = (await Promise.all(CSS_FILES.map((path) => readFile(resolve("src", path), "utf8")))).join("\n");
const altCss = await readFile(resolve("src/alt/styles/legacy-adapter.css"), "utf8");
const altDesignCss = await readFile(resolve("src/alt/styles/design.css"), "utf8");

let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });
afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

async function inChromium(markup, width, probe, { appClass = "sg-app", extraCss = "" } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: "light", reducedMotion: "reduce" });
  await page.route("**/*", (route) => route.abort());
  try {
    await page.setContent(`<div class="${appClass}" data-workspace-theme="union-ground"><main style="padding:0 16px">${markup}</main></div>`);
    await page.addStyleTag({ content: css + extraCss });
    return await page.evaluate(probe);
  } finally {
    await page.close();
  }
}

it.each(["en", "es"])("emphasizes the current Evidence page without filling the inactive tab (%s)", async (lang) => {
  window.history.replaceState({}, "", "/m/admin/evidence/notes");
  const api = { loadAdministrativeEvidence: vi.fn().mockResolvedValue({ fieldNoteBlocks: [], packets: [], actions: [], history: [] }) };
  const { container } = render(<LanguageProvider lang={lang}>
    <WorkspacePages view="admin" hat="admin" location={window.location.href} navigate={vi.fn()}>
      <AdministrativeEvidencePanel api={api} />
    </WorkspacePages>
  </LanguageProvider>);
  const evidence = container.querySelector("#admin-evidence-operations");
  const tabs = await inChromium(evidence.outerHTML, 320, () => [...document.querySelectorAll("a")].map((link) => {
    link.focus();
    const style = getComputedStyle(link);
    return [link.getAttribute("aria-current"), style.backgroundColor, style.borderBottomColor, style.outlineStyle];
  }));
  expect(tabs).toEqual([
    ["page", "rgba(0, 0, 0, 0)", "rgb(14, 64, 52)", "solid"],
    [null, "rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)", "solid"],
  ]);
});

// What a person sees of each summary: the browser's marker, or the app's chevron.
function summaryLooks() {
  return [...document.querySelectorAll("summary")].map((summary) => {
    const own = getComputedStyle(summary);
    const after = getComputedStyle(summary, "::after");
    summary.parentElement.open = true;
    const opened = getComputedStyle(summary, "::after").transform;
    summary.parentElement.open = false;
    return {
      text: summary.textContent.trim(),
      nativeMarker: own.display === "list-item" && own.listStyleType !== "none",
      chevron: after.content === '""' && after.borderRightWidth === "2px" && after.borderBottomWidth === "2px",
      turnsWhenOpened: opened !== after.transform,
    };
  });
}

function renderOverview(view, lang) {
  window.history.replaceState({}, "", `/m/${view}`);
  return render(<LanguageProvider lang={lang}>
    <WorkspacePages view={view} hat={view === "settings" ? undefined : view} location={window.location.href} navigate={vi.fn()}>
      <WorkspaceOverview />
    </WorkspacePages>
  </LanguageProvider>);
}

describe("section chooser on Admin, Settings and Advisor (S-J, B-30, B-52)", () => {
  for (const lang of ["en", "es"]) {
    for (const view of ["admin", "settings", "advisor"]) {
      it.each([1440, 320])(`draws each ${lang} ${view} section as a card with the app's chevron at %i px`, async (width) => {
        const { container } = renderOverview(view, lang);
        const directory = container.querySelector(".workspace-directory");
        expect(directory).not.toBeNull();
        const result = await inChromium(directory.outerHTML, width, () => ({
          rows: (() => {
            const rows = [];
            for (const summary of document.querySelectorAll(".workspace-directory summary")) {
              const own = getComputedStyle(summary);
              const after = getComputedStyle(summary, "::after");
              const details = getComputedStyle(summary.parentElement);
              summary.parentElement.open = true;
              const opened = getComputedStyle(summary, "::after").transform;
              summary.parentElement.open = false;
              rows.push({
                text: summary.textContent.trim(),
                nativeMarker: own.display === "list-item" && own.listStyleType !== "none",
                chevron: after.content === '""' && after.borderRightWidth === "2px",
                turnsWhenOpened: opened !== after.transform,
                // A flex row, so the chevron's auto margin puts it at the card's right edge.
                row: own.display,
                radius: parseFloat(details.borderTopLeftRadius),
                edge: parseFloat(details.borderTopWidth) + parseFloat(details.borderLeftWidth),
              });
            }
            return rows;
          })(),
          pageScroll: document.documentElement.scrollWidth > window.innerWidth,
        }));
        expect(result.rows.length).toBeGreaterThan(0);
        for (const row of result.rows) {
          expect(row, row.text).toMatchObject({ nativeMarker: false, chevron: true, turnsWhenOpened: true, row: "flex" });
          expect(row.radius, row.text).toBeGreaterThanOrEqual(10);
          expect(row.edge, row.text).toBeGreaterThanOrEqual(2);
        }
        expect(result.pageScroll).toBe(false);
      });
    }
  }
});

describe("other disclosures on the demo (B-14, B-12, A-14)", () => {
  const configuration = {
    settings: [{ key: "features.ai_assistant.enabled", kind: "boolean", label: "Compass", description: "The assistant.", value: true, defaultValue: true, minimum: null, maximum: null }],
    labelKeys: [],
    labelOverrides: {},
  };
  const api = { updateOrganizationSetting: vi.fn(), updateOrganizationLabel: vi.fn(), loadFailedLoginInbox: vi.fn().mockResolvedValue({ items: [] }), dispositionFailedLoginAttempt: vi.fn() };

  it.each(["en", "es"])("gives Feature switches' small-local guide (%s) a visible open and close marker", async (lang) => {
    const { container } = render(<LanguageProvider lang={lang}>
      <AdminSecurityConfiguration configuration={configuration} failedLoginInbox={{ items: [] }} api={api} reload={vi.fn()} onNotice={vi.fn()} />
    </LanguageProvider>);
    const guide = container.querySelector(".xus-config-guide");
    expect(guide).not.toBeNull();
    const [look] = await inChromium(guide.outerHTML, 1440, summaryLooks);
    expect(look).toMatchObject({ nativeMarker: false, chevron: true, turnsWhenOpened: true });
  });

  // Be heard's "Customize Compass home" and Forms' "Read submitted form", with
  // the exact classes their components render (MemberEngagement.jsx,
  // FormsView.jsx) under the real stylesheets.
  it.each([1440, 320])("replaces the browser triangle on Be heard and Forms disclosures at %i px", async (width) => {
    const markup = `<details class="eng-card eng-details"><summary>Customize Compass home</summary><p>Choose</p></details>`
      + `<details class="mforms-submission-review"><summary class="outline-pill">Read submitted form</summary><p>Answers</p></details>`
      + `<details><summary>A bare disclosure</summary><p>Body</p></details>`;
    const looks = await inChromium(markup, width, summaryLooks);
    for (const look of looks) expect(look, look.text).toMatchObject({ nativeMarker: false, chevron: true, turnsWhenOpened: true });
  });

  it("keeps the alternate staff directory on its legacy disclosure treatment", async () => {
    const { container } = renderOverview("admin", "en");
    const directory = container.querySelector(".workspace-directory").outerHTML;
    const look = await inChromium(`<div class="ug-legacy">${directory}</div>`, 1440, () => {
      const details = document.querySelector(".workspace-directory details");
      const summary = details.querySelector("summary");
      const body = details.querySelector(":scope > div");
      details.open = true;
      return {
        detailsBorder: getComputedStyle(details).borderTopWidth,
        summaryBottom: getComputedStyle(summary).borderBottomWidth,
        bodyTop: getComputedStyle(body).paddingTop,
        chevron: getComputedStyle(summary, "::after").width,
      };
    }, { appClass: "ugalt sg-app", extraCss: altCss });
    expect(look).toEqual({ detailsBorder: "0px", summaryBottom: "0px", bodyTop: "0px", chevron: "9px" });
  });

  it.each([1440, 320])("uses themed Settings directory cards and links in both shells at %i px", async (width) => {
    const { container } = renderOverview("settings", "es");
    const directory = container.querySelector(".workspace-directory").outerHTML;
    const inspect = () => {
      const details = document.querySelector(".workspace-directory details");
      const summary = details.querySelector("summary");
      details.open = true;
      const link = details.querySelector("a");
      link.focus();
      const card = getComputedStyle(details);
      const action = getComputedStyle(link);
      return {
        card: [card.backgroundColor, card.borderTopWidth, card.borderRadius],
        summary: [getComputedStyle(summary).fontWeight, getComputedStyle(summary, "::after").content],
        link: [action.backgroundColor, action.textDecorationLine, action.outlineWidth, link.getBoundingClientRect().height >= 48],
        pageScroll: document.documentElement.scrollWidth > innerWidth,
      };
    };
    const classic = await inChromium(`<div class="morehub">${directory}</div>`, width, inspect);
    const alt = await inChromium(`<div class="ug-alt-help"><div class="ug-legacy">${directory}</div></div>`, width, inspect, { appClass: "ugalt sg-app", extraCss: altDesignCss + altCss });
    expect(classic).toEqual({
      card: ["rgb(255, 255, 255)", "1px", "16px"],
      summary: ["800", '""'],
      link: ["rgb(220, 233, 226)", "none", "3px", true],
      pageScroll: false,
    });
    expect(alt).toEqual(classic);
  });

  it("leaves the alternate shell's own disclosure and the disclosures that draw their own marker alone", async () => {
    const markup = `<div class="ug-legacy"><details><summary>Alt row</summary><p>Body</p></details></div>`;
    const [alt] = await inChromium(markup, 1440, () => [...document.querySelectorAll("summary")].map((summary) => getComputedStyle(summary, "::after").width), { appClass: "ugalt sg-app", extraCss: altCss });
    expect(alt).toBe("9px");
    const own = `<details class="locked-out locked-out--collapsed"><summary>Other ways in</summary></details><details class="ftm-card__key"><summary>Key</summary></details><details class="xus-action-menu"><summary>More</summary></details>`;
    const afters = await inChromium(own, 1440, () => [...document.querySelectorAll("summary")].map((summary) => getComputedStyle(summary, "::after").content));
    expect(afters).toEqual(["none", "none", "none"]);
  });
});

describe("blank Default line on Feature switches (A-14)", () => {
  it.each(["en", "es"])("leaves the Default line out when a setting has no default value (%s)", (lang) => {
    const configuration = {
      settings: [
        { key: "links.custom_label", kind: "text", label: "Custom link label", description: "A label.", value: "", defaultValue: "", minimum: null, maximum: null },
        { key: "security.session_window_days", kind: "integer", label: "Session window", description: "Days.", value: 30, defaultValue: 30, minimum: 1, maximum: 90 },
        { key: "links.custom_url", kind: "text", label: "Custom link address", description: "An address.", value: null, defaultValue: null, minimum: null, maximum: null },
      ],
      labelKeys: [],
      labelOverrides: {},
    };
    const api = { updateOrganizationSetting: vi.fn(), updateOrganizationLabel: vi.fn(), loadFailedLoginInbox: vi.fn().mockResolvedValue({ items: [] }), dispositionFailedLoginAttempt: vi.fn() };
    const { container } = render(<LanguageProvider lang={lang}>
      <AdminSecurityConfiguration configuration={configuration} failedLoginInbox={{ items: [] }} api={api} reload={vi.fn()} onNotice={vi.fn()} />
    </LanguageProvider>);
    const word = lang === "en" ? "Default:" : "Predeterminado:";
    const facts = [...container.querySelectorAll("[id$='-facts']")].map((node) => node.textContent);
    expect(facts.length).toBe(3);
    for (const line of facts) expect(line).not.toMatch(new RegExp(`${word}\\s*(·|$)`));
    expect(facts.some((line) => line.includes(`${word} 30`))).toBe(true);
    // A null default is not blank: it keeps its dash, as on Main.
    expect(facts.some((line) => line.includes(`${word} —`))).toBe(true);
  });
});

describe("links with no class of their own (A-10)", () => {
  it("draws Member directory's Invite a roster from CSV and Invite a member in the app's link colour", async () => {
    render(<LanguageProvider lang="en"><p className="xus-note">
      <DeskPageLink path="/m/admin/roster-import">Invite a roster from CSV</DeskPageLink>{" · "}<DeskPageLink path="/m/admin/invitations">Invite a member</DeskPageLink>
    </p></LanguageProvider>);
    const markup = screen.getByText("Invite a roster from CSV").closest("p").outerHTML;
    const result = await inChromium(markup, 1440, () => {
      const probe = document.createElement("span");
      probe.style.color = "var(--primary)";
      document.querySelector(".sg-app").appendChild(probe);
      return { primary: getComputedStyle(probe).color, links: [...document.querySelectorAll("a")].map((link) => getComputedStyle(link).color) };
    });
    expect(result.links).toHaveLength(2);
    for (const color of result.links) {
      expect(color).not.toBe("rgb(0, 0, 238)");
      expect(color).toBe(result.primary);
    }
  });
});

// A disclosure that draws its own marker must be on the shared rule's
// exclusion list, or it would show two markers.
describe("the shared disclosure rule's exclusions", () => {
  it("names every details class whose summary draws its own marker", async () => {
    const { readdir } = await import("node:fs/promises");
    const sheets = (await readdir(resolve("src"), { recursive: true }))
      .filter((path) => path.endsWith(".css") && !path.startsWith("alt/"));
    const styles = await readFile(resolve("src/styles.css"), "utf8");
    const excluded = new Set(styles.match(/details:where\(:not\(([^)]*)\)\)\s*>\s*summary\s*\{/)[1].split(",").map((name) => name.trim().slice(1)));
    const drawing = new Set();
    for (const path of sheets) {
      const text = await readFile(resolve("src", path), "utf8");
      for (const [, name] of text.matchAll(/\.([\w-]+)(?:\[open\])?\s*>?\s*summary::(?:before|after)/g)) drawing.add(name);
    }
    drawing.delete("workspace-directory"); // moves the shared chevron, does not draw one
    // #12848 area 4: these place the shared chevron (a grid track, a 3px
    // nudge onto the label's centre); neither draws a marker of its own.
    drawing.delete("xus-event-tools");
    drawing.delete("reward-economy__item");
    // #12848 area 7 (U10-R2-29): moves the shared chevron 6px down onto the
    // first line of a wrapped label; it draws no marker of its own.
    drawing.delete("oi-breakdown");
    expect(drawing.size).toBeGreaterThan(0);
    for (const name of drawing) expect(excluded.has(name), name).toBe(true);
  });
});

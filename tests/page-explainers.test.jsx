// REQ-UG-EVERY-PAGE-EXPLAINS-ITS-TOOLS-20261130: every signed-in
// page carries an About this page panel naming its tools. These checks keep
// the registry whole: every navigation destination of every hat finds an
// entry, every entry's words exist in English and Spanish, and the panel adds
// no heading ahead of the page's own h1.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { catalogue } from "../src/lib/i18n.js";
// The tool names load on demand in the app (#13140); register them up front here.
import "../src/lib/i18n/features/pageExplainerToolsStrings.js";
import { spanishCatalogue } from "../src/lib/i18n/es.js";

const spanish = spanishCatalogue.es;
import { PAGE_EXPLAINERS } from "../src/features/pageExplainers/registry.js";
import { pageExplainerFor, toolsFor } from "../src/features/pageExplainers/lookup.js";
import { PageExplainer } from "../src/features/pageExplainers/PageExplainer.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { memberNavGroups } from "../src/alt/nav.js";
import { STAFF_ROLE_NAVIGATION } from "../src/lib/staffNavigation.js";
import { STAFF_TOOLS, staffToolAllowsHat } from "../src/lib/staffPlanes.js";
import { SETTINGS_PAGES, TAB_PAGE_GROUPS, WORKSPACE_PAGES } from "../src/lib/workspacePages.js";
import { CHAPTER_OFFICE_ROLES } from "../src/lib/chapterOfficeRoles.js";

afterEach(() => { window.history.replaceState({}, "", "/m"); });

const t = (key) => catalogue.en[key] ?? key;
const pathOnly = (path) => String(path).split(/[?#]/)[0];

function destinations() {
  const rows = [];
  for (const group of memberNavGroups(t)) for (const item of group.items) rows.push({ hat: "member", path: item.path });
  for (const page of SETTINGS_PAGES) rows.push({ hat: "member", path: page.path });
  for (const [hat, items] of Object.entries(STAFF_ROLE_NAVIGATION)) for (const item of items) rows.push({ hat, path: item.path });
  for (const tool of STAFF_TOOLS) for (const hat of Object.keys(STAFF_ROLE_NAVIGATION)) if (staffToolAllowsHat(tool.view, hat)) rows.push({ hat, path: tool.path });
  return rows.map((row) => ({ ...row, path: pathOnly(row.path) }));
}

function keysOf(entry) {
  const base = `pageExplainer.${entry.key}`;
  return [`${base}.purpose`, ...entry.tools.map((tool) => (typeof tool === "string" ? tool : tool.id)).flatMap((id) => [`${base}.${id}.name`, `${base}.${id}.what`])];
}

// Every routed page and tab (the workspace page table and each tab group).
function routedPages() {
  const paths = new Set();
  for (const page of WORKSPACE_PAGES) if (page.path) paths.add(pathOnly(page.path));
  for (const spec of Object.values(TAB_PAGE_GROUPS)) for (const tab of spec.tabs) paths.add(`${spec.base}/${tab}`);
  return [...paths];
}

describe("page explainer registry", () => {
  it("has an explainer for every navigation destination of every hat", () => {
    const rows = destinations();
    expect(rows.length).toBeGreaterThan(100);
    const missing = rows.filter(({ path, hat }) => !pageExplainerFor(path, hat, { allowDeferred: true })).map(({ path, hat }) => `${hat} ${path}`);
    expect(missing).toEqual([]);
  });

  // #11133: a focused tab inherited its parent's tools.
  it("has an entry of its own for every routed page and tab", () => {
    const registered = new Set(PAGE_EXPLAINERS.flatMap((entry) => [entry.path, ...(entry.aliases ?? [])]));
    expect(routedPages().filter((path) => !registered.has(path))).toEqual([]);
  });

  it("gives each entry a unique key, a purpose and at least one tool", () => {
    const keys = PAGE_EXPLAINERS.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const entry of PAGE_EXPLAINERS) {
      expect(entry.path.startsWith("/m"), entry.key).toBe(true);
      expect(entry.hats.length, entry.key).toBeGreaterThan(0);
      expect(entry.tools.length, entry.key).toBeGreaterThanOrEqual(1);
      const ids = entry.tools.map((tool) => (typeof tool === "string" ? tool : tool.id));
      expect(new Set(ids).size, entry.key).toBe(ids.length);
    }
  });

  it.each([["en", catalogue.en], ["es", spanish]])("words every entry in %s", (_lang, table) => {
    const missing = PAGE_EXPLAINERS.flatMap(keysOf).filter((key) => typeof table[key] !== "string" || !table[key].trim());
    expect(missing).toEqual([]);
  });

  it("never names the retired product or a union in its own words", () => {
    const words = PAGE_EXPLAINERS.flatMap(keysOf).flatMap((key) => [catalogue.en[key], (spanish)[key]]).join("\n");
    expect(words).not.toMatch(/Union Base|\bSEIU\b|\b509\b/);
  });

  it("matches the exact page first, then the page a deeper address sits under, never Home by prefix", () => {
    expect(pageExplainerFor("/m/voting").key).toBe("voting");
    expect(pageExplainerFor("/m/voting/past").path).toBe("/m/voting/past");
    expect(pageExplainerFor("/m/steward/caseload", "steward").key).toBe("stewardCaseload");
    expect(pageExplainerFor("/m/admin/evidence/actions", "admin").path).toBe("/m/admin/evidence/actions");
    expect(pageExplainerFor("/m/admin/evidence/notes/anything", "admin").path).toBe("/m/admin/evidence/notes");
    expect(pageExplainerFor("/m")?.path).toBe("/m");
    expect(pageExplainerFor("/m/no-such-page")).toBeNull();
  });

  it("describes the page App really renders for the hat", () => {
    // A staff hat's Home is its desk.
    expect(pageExplainerFor("/m", "steward").path).toBe("/m/steward");
    expect(pageExplainerFor("/m", "vp").path).toBe("/m/vp");
    // App renders Home for a view it resolves to "today" (classic /m/updates).
    expect(pageExplainerFor("/m/updates", "member", { view: "today" }).path).toBe("/m");
    expect(pageExplainerFor("/m/updates", "member", { view: "updates", shell: "alt" }).path).toBe("/m/updates");
    // Not Found, and a staff page under the Member hat, explain nothing.
    expect(pageExplainerFor("/m/admin/no-such-page", "member", { view: "notFound" })).toBeNull();
    expect(pageExplainerFor("/m/admin/access", "member")).toBeNull();
    // The member's Network tab, whichever address opened it.
    expect(pageExplainerFor("/m/coordination/network", "member").path).toBe("/m/network");
    expect(pageExplainerFor("/m/tasks/board", "steward", { view: "tasks", shell: "alt" }).key).toBe("tasksBoard");
  });

  it("shows a tool only to the hats it is for", () => {
    const entry = { tools: ["a", { id: "b", hats: ["admin"] }] };
    expect(toolsFor(entry, "member").map((tool) => tool.id)).toEqual(["a"]);
    expect(toolsFor(entry, "admin").map((tool) => tool.id)).toEqual(["a", "b"]);
  });

  // #11133: account pages every authorized staff hat
  // keeps (App's STAFF_SHARED_ACCOUNT_VIEWS) are explained under that hat.
  it.each(["steward", "coordinator", "advisor", "admin", "vp", ...CHAPTER_OFFICE_ROLES])("explains the account pages under the %s hat", (hat) => {
    const account = ["/m/settings", ...SETTINGS_PAGES.map((page) => pathOnly(page.path)), "/m/access-history", "/m/appointments", "/m/guide", "/m/pulse"];
    for (const path of account) {
      expect(pageExplainerFor(path, hat, { allowDeferred: true }), `${hat} ${path}`).not.toBeNull();
    }
  });

  // The chapter office hats also keep My chapter outside its staff-only tabs.
  it.each(CHAPTER_OFFICE_ROLES)("explains My chapter under the %s hat, never its staff-only tab", (hat) => {
    expect(pageExplainerFor("/m/organize", hat)).not.toBeNull();
    expect(pageExplainerFor("/m/organize/record", hat)).not.toBeNull();
    expect(pageExplainerFor("/m/organize/connections", hat)).toBeNull();
  });

  it("leaves held, fixture-only and account-dependent tabs to their own view", () => {
    for (const [path, hat] of [["/m/integrations/scim", "admin"], ["/m/campaigns/studio/live", "steward"], ["/m/settings/security", "member"]]) {
      expect(pageExplainerFor(path, hat), path).toBeNull();
      expect(pageExplainerFor(path, hat, { allowDeferred: true })?.path, path).toBe(path);
    }
  });
});

describe("PageExplainer", () => {
  it.each([
    ["en", "About this page", "Guide data settings", "Data retention schedule"],
    ["es", "Sobre esta página", "Configuración de datos de la Guía", "Calendario de retención de datos"],
  ])("uses the account and data page's tool names in the guide (%s)", (lang, panelName, compass, retention) => {
    render(<LanguageProvider lang={lang}><PageExplainer pathname="/m/admin/lifecycle" hat="admin" /></LanguageProvider>);
    const panel = within(screen.getByRole("complementary", { name: panelName }));
    fireEvent.click(panel.getByRole("button"));
    expect(panel.getByText(compass)).toBeVisible();
    expect(panel.getByText(retention)).toBeVisible();
  });


  it("draws the purpose, and every tool once the reader opens the list, with no heading", () => {
    render(<LanguageProvider><PageExplainer pathname="/m/voting" hat="member" /></LanguageProvider>);
    const panel = screen.getByRole("complementary", { name: "About this page" });
    const entry = { ...pageExplainerFor("/m/voting"), tools: toolsFor(pageExplainerFor("/m/voting"), "member") };
    expect(within(panel).getByText(catalogue.en["pageExplainer.voting.purpose"])).toBeTruthy();
    // Closed, the list is not mounted: the page's own labels are not doubled.
    expect(within(panel).queryAllByRole("listitem")).toHaveLength(0);
    const toggle = within(panel).getByRole("button", { name: `Tools on this page · ${entry.tools.length}` });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const list = within(panel).getByRole("list");
    expect(toggle.getAttribute("aria-controls")).toBe(list.id);
    expect(within(list).getAllByRole("listitem")).toHaveLength(entry.tools.length);
    expect(within(list).getByText(catalogue.en["pageExplainer.voting.ballots.name"])).toBeTruthy();
    expect(within(panel).queryAllByRole("heading")).toHaveLength(0);
    fireEvent.click(toggle);
    expect(within(panel).queryAllByRole("listitem")).toHaveLength(0);
  });

  it("closes the open tools list on Escape and returns focus to its toggle (#12876)", () => {
    render(<LanguageProvider><PageExplainer pathname="/m/voting" hat="member" /></LanguageProvider>);
    const panel = screen.getByRole("complementary", { name: "About this page" });
    const toggle = within(panel).getByRole("button");
    fireEvent.click(toggle);
    const tool = within(panel).getAllByRole("listitem")[0];
    fireEvent.keyDown(tool, { key: "Escape" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(panel).queryAllByRole("listitem")).toHaveLength(0);
    expect(document.activeElement).toBe(toggle);
    // Escape with the list closed is left to the page.
    fireEvent.keyDown(toggle, { key: "Escape" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps the purpose and lists no tools where the view withholds them", () => {
    render(<LanguageProvider><PageExplainer pathname="/m/settings/security" hat="member" allowDeferred showTools={false} /></LanguageProvider>);
    const panel = screen.getByRole("complementary", { name: "About this page" });
    expect(within(panel).getByText(catalogue.en["pageExplainer.settingsSecurity.purpose"])).toBeTruthy();
    expect(within(panel).queryByRole("button")).toBeNull();
  });

  it("draws nothing for a page with no entry", () => {
    const { container } = render(<LanguageProvider><PageExplainer pathname="/m/no-such-page" /></LanguageProvider>);
    expect(container.innerHTML).toBe("");
  });

  // At phone width it comes last: page-help-last-at-phone-width.test.jsx.
  it("sits in every workspace page ahead of the page, which keeps its own h1", () => {
    const fixtureWidth = window.innerWidth;
    window.innerWidth = 1280;
    onTestFinished(() => { window.innerWidth = fixtureWidth; });
    window.history.replaceState({}, "", "/m/rewards");
    render(<LanguageProvider><WorkspacePages view="rewards" location="/m/rewards" navigate={() => {}} hat="member"><h1>Contributions</h1></WorkspacePages></LanguageProvider>);
    const panel = screen.getByRole("complementary", { name: "About this page" });
    const heading = screen.getByRole("heading", { level: 1, name: "Contributions" });
    expect(panel.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("is left out where the caller asks", () => {
    window.history.replaceState({}, "", "/m/rewards");
    render(<LanguageProvider><WorkspacePages view="rewards" location="/m/rewards" navigate={() => {}} hat="member" explainer={false}><h1>Contributions</h1></WorkspacePages></LanguageProvider>);
    expect(screen.queryByRole("complementary", { name: "About this page" })).toBeNull();
  });
});

// The classic phone Home feed and the new view's All updates are mounted
// outside WorkspacePages. App mounts their explainers directly.
describe("pages App mounts outside WorkspacePages", () => {
  const app = readFileSync("src/App.jsx", "utf8");
  it("mounts the panel on the classic phone Home feed and new-view All updates", () => {
    // Home: the greeting and the day's items first, the page's help below them.
    expect(app).toContain('{views.today}<div className="home-page-help"><PageExplainer pathname="/m" hat="member" view="today" /></div>');
    expect(app).toMatch(/<DotGrid \/><PageWithHelp help=\{<PageExplainer pathname="\/m\/updates" [^>]*\/>\}>\{views\.updates\}<\/PageWithHelp>/);
  });
});

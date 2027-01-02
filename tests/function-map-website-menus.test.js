// @vitest-environment node
// Record #13590, area 3 (docs/contracts/standards-index.md, 2.18): the
// website's menus take each function's id and name from the one function list,
// config/function-map.json, with no second copy.
//
// - Id: a menu row names the view it opens and the list says which function
//   owns that view, so every row that opens a page must resolve to a function
//   of the list (functionIdForView). A row for a view the list does not name
//   fails here as well as in tests/function-map.test.js.
// - Name: where a menu's English name for a function is the list's name, the
//   English table reads it from the list (functionName in
//   src/lib/i18n/locales/en), never a typed copy. Where they differ today,
//   which name wins is a choice to make (2.18, 5.6), so the differences are pinned below: once it
//   is made, change the list or the menu and this pin.
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import functionMap from "../config/function-map.json" with { type: "json" };
import { MEMBER_PATH_VIEWS, STAFF_TOOL_PATH_VIEWS } from "../src/lib/appRoutes.js";
import { functionIdForView, functionName } from "../src/lib/functionMap.js";
import { t } from "../src/lib/i18n.js";
import { organizationAdminStrings as spanishOrganizationAdmin } from "../src/lib/i18n/locales/es/organizationAdmin.js";
import { FEATURE_GROUPS, MEMBER_WORK_ITEMS, SITE_GUIDE_ITEM } from "../src/lib/mobileNav.js";
import { SHORTCUT_CATALOG } from "../src/lib/navigationPreferences.js";
import { RAIL_EXTRA_ITEMS, STAFF_WORK_RAIL_ITEM } from "../src/lib/railItems.js";
import { STAFF_ROLE_NAVIGATION, STAFF_TAB_PAGES } from "../src/lib/staffNavigation.js";
import { STAFF_PLANES, STAFF_TOOLS } from "../src/lib/staffPlanes.js";
import { memberNavGroups, staffNavGroups } from "../src/alt/nav.js";

const ROOT = process.cwd();
const PATH_VIEWS = { ...MEMBER_PATH_VIEWS, ...STAFF_TOOL_PATH_VIEWS };
const read = (path) => readFileSync(resolve(ROOT, path), "utf8");

// The desktop rail's member rows are single-line literals in DesktopRail.jsx,
// read as text so the test does not mount React.
function desktopRailRows() {
  const source = read("src/components/DesktopRail.jsx");
  return [...source.matchAll(/\{ key: "([a-zA-Z0-9-]+)",(?: viewKey: "([A-Za-z0-9]+)",)? labelKey: "([\w.]+)", path: "([^"]+)"/g)]
    .map(([, key, viewKey, labelKey, path]) => ({ key, viewKey, labelKey, path }));
}

const identity = (key) => key;
const MENUS = {
  "phone All features card (mobileNav.js)": FEATURE_GROUPS.flatMap((group) => group.items),
  "phone Work card (mobileNav.js)": MEMBER_WORK_ITEMS,
  "site guide row (mobileNav.js)": [SITE_GUIDE_ITEM],
  "rail extras (railItems.js)": [...RAIL_EXTRA_ITEMS, STAFF_WORK_RAIL_ITEM],
  "desktop rail member rows (DesktopRail.jsx)": desktopRailRows(),
  "pinned shortcuts (navigationPreferences.js)": SHORTCUT_CATALOG,
  "staff planes (staffPlanes.js)": STAFF_PLANES,
  "staff tools (staffPlanes.js)": STAFF_TOOLS,
  "staff navigation (staffNavigation.js)": Object.values(STAFF_ROLE_NAVIGATION).flat(),
  "staff tab pages (staffNavigation.js)": STAFF_TAB_PAGES,
  "alternate shell member groups (alt/nav.js)": memberNavGroups(identity).flatMap((group) => group.items),
  "alternate shell staff groups (alt/nav.js)": STAFF_PLANES.flatMap((plane) => staffNavGroups(identity, plane.key).flatMap((group) => group.items)),
};

// The view a row opens: its own viewKey, the view its address mounts, then
// its key, as App.navigate and the rails resolve it.
function viewOf(row) {
  const path = String(row.path ?? "").split(/[?#]/)[0];
  return row.viewKey ?? row.view ?? PATH_VIEWS[path] ?? row.key;
}

// Rows that open a dialog or an overlay rather than a page.
const opensPage = (row) => Boolean(row?.path) && !row.action;

function menuRows() {
  return Object.entries(MENUS).flatMap(([menu, rows]) => rows.filter(opensPage).map((row) => ({ menu, ...row, view: viewOf(row) })));
}

// Menu rows that name a function, with one English label each: the top-level
// rows, not a desk's own section pages (a staff plane's sectionId rows and its
// extra pages are pages of the desk function, named for the page).
// Labels that name something other than the function: the hat switcher names
// a role, and these rows name one page or one action inside a function.
const NOT_A_FUNCTION_NAME = new Set([
  "demo.hatMember", "demo.hatSteward", "demo.hatCoordinator", "demo.hatRegionalRep", "demo.hatAdvisor", "demo.hatAdmin", "demo.hatVp",
  "altShell.caseBoard", // a desk's case board page
  "nav.findSteward", // the Find my steward action on Home
  "requests.title", // the Requests page under Settings
  "nav.memberImports", "nav.rosterOfficer", // tab pages
  "nav.payBargaining", "nav.supportHandoffs", "nav.coordinationMobilize", "nav.campaignsPolls", // tab pages
  "staffnav.officerRoles", "staffnav.chapterBudgets", // parts of The record, opened at that part
]);
const functionRows = () => menuRows().filter((row) => !row.sectionId && row.labelKey && !row.label && !NOT_A_FUNCTION_NAME.has(row.labelKey));
// A row keyed by a function that the list places inside another page (its
// webInside view) names that function, not the page it opens: the
// coordinator's Chapter notices row opens Messages (December
// 18, 2026; record #14646 area 3).
const INSIDE_FUNCTIONS = new Map(functionMap.functions.filter((entry) => entry.webInside).map((entry) => [entry.id, entry.webInside]));
const functionOfRow = (row) => (INSIDE_FUNCTIONS.get(row.key) === row.view ? row.key : functionIdForView(row.view));

// Where a menu and the list name a function differently. Every name was chosen on December 10,
// 2026, so none is left; a new difference is a new choice
// (2.18, 5.6) and is listed here until he makes it.
// This edition keeps five short menu names of its own.
const NAME_DIFFERENCES = {
  "demo.hatOrganize": "campaigns",
  "nav.issues": "cases",
  "nav.myChapter": "campaigns",
  "nav.rights": "rights",
  "nav.work": "my-work",
};

function englishTables() {
  // Every English area module: a staff desk's menu name is also its page
  // title, which lives in that desk's own module (admin.js, steward.js, ...).
  const dir = "src/lib/i18n/locales/en";
  return readdirSync(resolve(ROOT, dir)).filter((file) => file.endsWith(".js")).sort().map((file) => read(`${dir}/${file}`)).join("\n");
}

describe("the website's menus read the function list (2.18, record #13590 area 3)", () => {
  it("resolves every menu row that opens a page to one function of the list", () => {
    const unknown = menuRows().filter((row) => !functionIdForView(row.view)).map((row) => `${row.menu}: ${row.key} (view ${row.view})`);
    expect(unknown).toEqual([]);
  });

  it("reads every English menu name the list shares from the list, never a typed copy", () => {
    const source = englishTables();
    const typedCopies = [];
    const differences = {};
    for (const row of functionRows()) {
      const id = functionOfRow(row);
      const english = t("en", row.labelKey);
      if (english === functionName(id)) {
        if (!source.includes(`"${row.labelKey}": functionName(${JSON.stringify(id)}),`)) typedCopies.push(`${row.menu}: ${row.labelKey} types "${english}"`);
      } else {
        differences[row.labelKey] = id;
      }
    }
    expect([...new Set(typedCopies)]).toEqual([]);
    expect(Object.fromEntries(Object.entries(differences).sort())).toEqual(NAME_DIFFERENCES);
  });

  it("names only functions the list has in the English tables", () => {
    const ids = new Set(functionMap.functions.map((entry) => entry.id));
    const named = [...englishTables().matchAll(/functionName\("([a-z0-9-]+)"\)/g)].map((match) => match[1]);
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((id) => !ids.has(id))).toEqual([]);
  });

  it("names the coordinator's notices row Campaign notices in both languages", () => {
    const row = STAFF_ROLE_NAVIGATION.coordinator.find((entry) => entry.key === "chapter-notices");
    expect(functionOfRow({ ...row, view: viewOf(row) })).toBe("chapter-notices");
    expect(t("en", row.labelKey)).toBe(functionName("chapter-notices"));
    expect(t("en", row.labelKey)).toBe("Campaign notices");
    expect(spanishOrganizationAdmin[row.labelKey]).toBe("Avisos de la campaña");
  });

  it("keeps every name the English tables read equal to the list's", () => {
    for (const [key, id] of [["nav.messages", "messages"], ["eventsDesk.navLabel", "events-desk"], ["nav.home", "home"]]) {
      expect(t("en", key)).toBe(functionName(id));
    }
    expect(() => functionName("no-such-function")).toThrow(/no function/);
  });
});

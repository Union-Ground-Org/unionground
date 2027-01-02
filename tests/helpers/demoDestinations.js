import { appViewForPath } from "../../src/lib/appRoutes.js";
import { FEATURE_GROUPS, MEMBER_WORK_ITEMS } from "../../src/lib/mobileNav.js";
import { ORGANIZER_RAIL_ITEMS } from "../../src/lib/productIdentity.js";
import { STAFF_ROLE_NAVIGATION, visibleStaffNavigation } from "../../src/lib/staffNavigation.js";
import { STAFF_PLANES, STAFF_TOOLS, staffToolAllowsHat } from "../../src/lib/staffPlanes.js";
import { NESTED_TAB_PAGE_GROUP_BASES, SETTINGS_PAGES, TAB_PAGE_GROUPS } from "../../src/lib/workspacePages.js";

// Every page each demo role can open, read from the navigation the shells
// draw, so a page added to a rail, a desk, a tab strip or a page menu is
// covered the day it ships. tests/demo-opens-every-page-*.test.jsx open each
// one over the public demo's own data.
//
// A role is its internal id: member (Worker), organize (Organizer), steward
// (Committee), coordinator (Campaign lead), advisor, admin, vp (Campaign chair).
export const DEMO_HAT_IDS = Object.freeze(["member", ...STAFF_PLANES.map((plane) => plane.key)]);

const routable = (item) => typeof item?.path === "string" && item.path.startsWith("/m") && !item.action;

function unique(paths) {
  return [...new Set(paths)];
}

// Where a hat lands for a workspace whose own page is reached under another
// address: the Worker opens the coordination desk at its member-safe alias.
const WORKSPACE_ENTRANCES = Object.freeze({ "/m/network": "/m/coordination" });

// Tabs a workspace's tab strip does not show as a tab, so no hat reaches them
// by a tab link. The automation desk's definition, run and builder pages open
// from a row or a button on another tab, with the record they show.
const UNLISTED_TABS = Object.freeze({
  automation: ["definition", "run", "builder"],
});

// Older addresses that open another group's pages: /m/admin/automations/* and
// /m/vp/automations/* land on the shared automation desk at /m/automations/*,
// which the Admin and Campaign chair inventories already hold.
const ALIAS_GROUPS = Object.freeze(["adminAutomation", "vpAutomation"]);

// The tab pages of every workspace a hat opens: a group is reached when one
// of the hat's destinations is the workspace's own page, one of its tabs, or
// the page the workspace sits inside (/m/campaigns holds the engagement and
// studio desks, /m/admin the admin sections). A member hat never gets a
// staff-only tab; its URL is refused to a member (workspacePages.js).
function workspaceTabPages(hat, destinations) {
  const reached = destinations.map((path) => WORKSPACE_ENTRANCES[path] || path);
  return Object.entries(TAB_PAGE_GROUPS).flatMap(([group, spec]) => {
    if (ALIAS_GROUPS.includes(group)) return [];
    // The workspace's own address counts only when it opens that workspace:
    // the Organizer's /m/organize is its own plane, not the hub's tab strip.
    const opened = reached.some((path) => (path === spec.base && [spec.view, null].includes(appViewForPath(path)))
      || path.startsWith(`${spec.base}/`)
      || (path !== "/m" && spec.base.startsWith(`${path}/`)));
    if (!opened) return [];
    const hidden = new Set([...(UNLISTED_TABS[group] || []), ...(hat === "member" ? spec.staffOnlyTabs || [] : [])]);
    return spec.tabs.filter((tab) => !hidden.has(tab)).map((tab) => `${spec.base}/${tab}`);
  });
}

// Settings opens under every role, and its menu offers the same pages to each.
// The demo leaves out two: it has no account to secure and nobody to ask.
const DEMO_HIDES = Object.freeze(["/m/settings/security", "/m/settings/requests"]);
const SETTINGS_DESTINATIONS = Object.freeze(["/m/settings", ...SETTINGS_PAGES.map((page) => page.path).filter((path) => !DEMO_HIDES.includes(path))]);

function demoDestinationsForHat(hat) {
  let pages;
  if (hat === "member") {
    pages = [
      "/m",
      "/m/work",
      ...FEATURE_GROUPS.flatMap((group) => group.items).filter(routable).map((item) => item.path),
      ...MEMBER_WORK_ITEMS.filter(routable).map((item) => item.path),
    ];
  } else if (hat === "organize") {
    pages = ORGANIZER_RAIL_ITEMS.filter(routable).map((item) => item.path);
  } else {
    const desk = visibleStaffNavigation(STAFF_ROLE_NAVIGATION[hat] || [], true).filter(routable).map((item) => item.path);
    const tools = STAFF_TOOLS.filter((tool) => staffToolAllowsHat(tool.view, hat)).map((tool) => tool.path);
    pages = [`/m/${hat}`, ...desk, ...tools];
  }
  return unique([...pages, ...workspaceTabPages(hat, unique(pages)), ...SETTINGS_DESTINATIONS]);
}

export const DEMO_DESTINATIONS = Object.freeze(Object.fromEntries(
  DEMO_HAT_IDS.map((hat) => [hat, Object.freeze(demoDestinationsForHat(hat))]),
));

// Workspace pages (src/lib/workspacePages.js WORKSPACE_PAGES, the list every
// page menu and tab strip reads) that no hat's inventory opens, each with the
// reason. tests/demo-seed-every-destination.test.js fails on any other page
// left out, so a new menu page cannot skip the seeded-destination check.
export const DEMO_UNVISITED_WORKSPACE_PAGES = Object.freeze([
  ...DEMO_HIDES.map((path) => ({ path, reason: "the demo does not offer it" })),
  ...Object.values(STAFF_ROLE_NAVIGATION).flatMap((items) => items.filter((item) => item.sectionId && !visibleStaffNavigation([item], true).length))
    .map((item) => ({ path: item.path, reason: "the demo's menus leave it out" })),
  // A nested workspace's own address replaces itself with its first tab
  // (WorkspacePages.jsx), which the inventory opens.
  ...NESTED_TAB_PAGE_GROUP_BASES.filter((spec) => !ALIAS_GROUPS.includes(spec.group)).map((spec) => ({
    path: spec.base, reason: "lands on its first tab",
  })),
  ...ALIAS_GROUPS.flatMap((group) => [TAB_PAGE_GROUPS[group].base, ...TAB_PAGE_GROUPS[group].tabs.map((tab) => `${TAB_PAGE_GROUPS[group].base}/${tab}`)])
    .map((path) => ({ path, reason: "older address for the shared automation desk" })),
  ...Object.entries(UNLISTED_TABS).flatMap(([group, tabs]) => tabs.map((tab) => ({
    path: `${TAB_PAGE_GROUPS[group].base}/${tab}`, reason: "opens from a row or button with the record it shows",
  }))),
]);

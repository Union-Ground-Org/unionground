import { workspaceBasePath } from "../../lib/staffPlanes.js";
import { PAGE_EXPLAINERS } from "./registry.js";
import { learningSectionFromLocation } from "../learningContent/routes.js";
import { TAB_PAGE_GROUPS } from "../../lib/workspacePages.js";

// The quotes and lessons editor's own entry: the page Settings and Rights
// show for ?learning=manage. It is not an address, and the colon keeps the
// link inventory from reading it as one (tests/in-app-link-inventory.test.js).
export const LEARNING_EDITOR_PATH = "/m/learning:manage";
const LEARNING_EDITOR_BASES = ["/m/settings", "/m/rights"];

const normalize = (pathname) => (String(pathname || "/").split(/[?#]/)[0].replace(/\/+$/, "") || "/");
const pathsOf = (entry) => [entry.path, ...(entry.aliases ?? [])];

// The address whose page is really on screen. App renders Home for a view
// it resolves to "today" (classic /m/updates included), a staff hat's own
// desk on Home, the Not Found page for an unknown address, and the member's
// Network tab at /m/network whichever address opened it.
function renderedPath(pathname, hat, view, search) {
  const path = normalize(pathname);
  if (view === "notFound") return null;
  // ?learning=manage on Settings or Rights selects the quotes and lessons
  // editor in place of the page (src/features/learningContent/routes.js),
  // whose view draws the editor's own entry.
  if (search && learningSectionFromLocation(`${path}${search}`) === "manage" && LEARNING_EDITOR_BASES.includes(path)) return LEARNING_EDITOR_PATH;
  if (hat && hat !== "member" && (path === "/m" || view === hat)) return path === "/m" ? workspaceBasePath(hat) : path;
  if (view === "today") return "/m";
  if (hat === "member" && path === "/m/coordination/network") return "/m/network";
  return path;
}

// The explainer for the page at `pathname`, worn under `hat`, as `view`
// renders it in `shell` ("classic" or "alt"). Only an entry for this hat
// counts. An exact address (or alias) wins; otherwise the longest
// registered address the path sits under (a case or definition detail
// under its list), never Home's bare /m. Every routed tab has its own
// entry, so a tab never inherits its parent's tools. An entry written for
// one shell wins in that shell. A deferred entry is a tab whose view decides
// whether it is on screen (a held feature, a fixture-only studio, Security on
// a shared account): only the view itself, passing `allowDeferred`, draws it,
// and the shared mount draws nothing there. An entry with a `fallback` is a
// tab its view replaces with another when it refuses a capability (the
// Coordination desk shows Missions for a staff tab its actor cannot open):
// once `access` says no, the page drawn in its place is explained.
// On a page with
// tabs, the About card holds the height of the longest of its tabs' sentences,
// so switching tabs never moves the page. A tab set is a routed tab group
// (src/lib/workspacePages.js), whose base is a page too. The longest tab address
// that holds the address wins.
const EXPLAINER_TAB_SETS = Object.freeze([
  ...Object.values(TAB_PAGE_GROUPS).map(({ base, tabs }) => ({ base, tabs: tabs.map((tab) => `${base}/${tab}`) })),
]);

export function tabSiblingPaths(pathname) {
  const path = normalize(pathname);
  let best = null;
  let bestLength = -1;
  for (const set of EXPLAINER_TAB_SETS) {
    const held = [
      ...(set.base === path ? [set.base] : []),
      ...set.tabs.filter((tab) => path === tab || path.startsWith(`${tab}/`)),
    ];
    for (const address of held) {
      if (address.length > bestLength) { best = set; bestLength = address.length; }
    }
  }
  return best ? [...(best.base ? [best.base] : []), ...best.tabs] : [];
}

// The other tabs' explainer keys the hat can reach, for the card to reserve.
export function tabSiblingKeys(entry, pathname, hat = "member", options = {}) {
  const keys = new Set();
  for (const path of tabSiblingPaths(pathname)) {
    const sibling = pageExplainerFor(path, hat, { ...options, search: "" });
    if (sibling && sibling.key !== entry.key) keys.add(sibling.key);
  }
  return [...keys];
}

export function pageExplainerFor(pathname, hat = "member", options = {}) {
  const entry = matchEntry(pathname, hat, options);
  const fallback = entry?.fallback;
  if (fallback && options.access?.[fallback.unless] === false) return matchEntry(fallback.to, hat, { ...options, search: "" });
  return entry;
}

function matchEntry(pathname, hat, { view = null, shell = "classic", allowDeferred = false, search = "" } = {}) {
  const wearing = hat || "member";
  const path = renderedPath(pathname, wearing, view, search);
  if (!path) return null;
  let best = null;
  // A page with an entry of its own that this hat does not reach (a staff-only
  // tab under a chapter office hat) is explained by nothing, never by the
  // page above it.
  let ownedElsewhere = false;
  for (const entry of PAGE_EXPLAINERS) {
    if (entry.shell && entry.shell !== shell) continue;
    if (!entry.hats.includes(wearing)) {
      if (pathsOf(entry).includes(path)) ownedElsewhere = true;
      continue;
    }
    for (const candidate of pathsOf(entry)) {
      const exact = candidate === path;
      const under = candidate !== "/m" && path.startsWith(`${candidate}/`);
      if (!exact && !under) continue;
      const score = (exact ? 1_000_000 : 0) + candidate.length * 10 + (entry.shell ? 1 : 0);
      if (!best || score > best.score) best = { entry, score };
    }
  }
  if (ownedElsewhere && best && !pathsOf(best.entry).includes(path)) return null;
  if (best?.entry.deferred && !allowDeferred) return null;
  return best?.entry ?? null;
}

// The entry's tools this hat sees: a tool may name the hats it is for, and
// the capabilities its page must grant (`needs`; "!name" for a tool shown
// only while the page withholds that capability, such as the step-up of a
// PIN sign-in). Without `access`, only the hat decides (the coverage tests).
export function toolsFor(entry, hat = "member", access = null) {
  return entry.tools
    .map((tool) => (typeof tool === "string" ? { id: tool } : tool))
    .filter((tool) => !tool.hats || tool.hats.includes(hat || "member"))
    .filter((tool) => !access || (tool.needs ?? []).every((need) => (need.startsWith("!") ? access[need.slice(1)] === false : access[need] === true)));
}

// The capabilities the page has refused outright (answered no) that keep one
// of this hat's tools off the list, each named once, so the panel can say
// what access the missing tools need. An unanswered capability is not named.
export function withheldNeeds(entry, hat = "member", access = {}) {
  const refused = new Set();
  for (const tool of toolsFor(entry, hat)) {
    const first = (tool.needs ?? []).find((need) => !need.startsWith("!") && access[need] === false);
    if (first) refused.add(first);
  }
  return [...refused];
}

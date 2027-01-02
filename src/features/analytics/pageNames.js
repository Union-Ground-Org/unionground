// The usage table names each page the way the
// rail, shortcuts and staff navigation already do ("Home", not "/m"), so one
// page has one name. A path no navigation entry names keeps its address
// rather than borrowing a neighbour's name.
import { SHORTCUT_CATALOG } from "../../lib/navigationPreferences.js";
import { WORKSPACE_PAGES } from "../../lib/workspacePages.js";
import { STAFF_ROLE_NAVIGATION } from "../../lib/staffNavigation.js";
import { FEATURE_GROUPS, MEMBER_WORK_ITEMS, SITE_GUIDE_ITEM } from "../../lib/mobileNav.js";

let labelKeys = null;

function pageLabelKeys() {
  if (labelKeys) return labelKeys;
  labelKeys = new Map();
  const items = [...SHORTCUT_CATALOG, ...MEMBER_WORK_ITEMS, ...FEATURE_GROUPS.flatMap((group) => group.items || []),
    SITE_GUIDE_ITEM, ...WORKSPACE_PAGES, ...Object.values(STAFF_ROLE_NAVIGATION).flat()];
  for (const item of items) {
    if (!item?.path || !item?.labelKey) continue;
    const path = item.path.split(/[?#]/)[0].replace(/(.)\/+$/, "$1");
    if (!labelKeys.has(path)) labelKeys.set(path, item.labelKey);
  }
  return labelKeys;
}

// The page's name in the viewer's language, or its address when no
// navigation entry names it.
export function analyticsPageName(path, t) {
  const key = pageLabelKeys().get(String(path || "").replace(/(.)\/+$/, "$1"));
  const name = key ? t(key) : "";
  return name && name !== key ? name : path;
}

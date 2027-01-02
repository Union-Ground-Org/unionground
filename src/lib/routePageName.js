import { memberPageTitle } from "../alt/nav.js";
import { FEATURE_GROUPS } from "./mobileNav.js";
import { STAFF_ROLE_NAVIGATION } from "./staffNavigation.js";
import { workspacePageForLocation } from "./workspacePages.js";

// An in-app navigation's wait
// names the page it is opening ("Opening Automations…"), not the app as if
// it were starting cold. The name is the page's own navigation label: the
// worn staff hat's entry for the address (the longest one it sits under, so a
// tab shows its page), then the workspace page at that address, then the
// member page for the view. Null when nothing names it; the wait then keeps
// the generic line.
export function routePageName(t, location, view, hat = "member") {
  const path = String(location || "").split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  let best = null;
  for (const item of hat && hat !== "member" ? STAFF_ROLE_NAVIGATION[hat] ?? [] : []) {
    if (!item.path || !item.labelKey) continue;
    const exact = item.path === path;
    const under = item.path !== "/m" && path.startsWith(`${item.path}/`);
    if ((exact || under) && (!best || item.path.length > best.path.length)) best = item;
  }
  const page = best ?? workspacePageForLocation(path);
  if (page?.labelKey) return t(page.labelKey);
  const member = view ? memberPageTitle(t, view) : null;
  if (member) return member;
  // A member page the alternate shell's groups leave
  // out (Pulse) is named from the classic rail's list, by its exact address.
  const feature = FEATURE_GROUPS.flatMap((group) => group.items).find((item) => item?.path === path && item.labelKey);
  return feature ? t(feature.labelKey) : null;
}

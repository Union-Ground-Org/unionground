import { featureGroupsForRoles, featureNameHolds, normalizeFeatureSearch, withMyCampaignGroup, withoutDuesGroups, type HatFunction, type HatFunctionGroup, type LiveStaffRole } from '../lib/hatFunctions';
import { nativeFeatureMatches } from '../lib/nativeUiCopy';

// Record #14728:
// the phone's main Search also finds a tool, by its name or by
// the search words the All features drawer already answers to
// (FEATURE_SEARCH_TERMS through nativeFeatureMatches; there is no second word
// list), and lists it before the case, form, event, rights guide and ballot
// rows. Only a tool the drawer lists for the person's current role and chapter
// can be found: the groups come from the same role filter the drawer uses.

export type SearchToolRow = {
  id: string;
  scope: 'tools';
  title: string;
  body: string;
  href: string;
};

/** The drawer's role and chapter filter: the groups All features lists. */
export function searchableToolGroups(
  chapterRoles: readonly LiveStaffRole[],
  organizationRoles: readonly LiveStaffRole[] = [],
  coordinatorNotices = false,
  runsDues: boolean | null | undefined = null,
): HatFunctionGroup[] {
  return withMyCampaignGroup(withoutDuesGroups(featureGroupsForRoles(chapterRoles, organizationRoles, coordinatorNotices), runsDues));
}

// The drawer keeps these two catalogue entries for search and saved pins but
// shows each destination once, under the entry that shares its address.
const ALIAS_KEYS = new Set(['chapter-memberships', 'profile']);
// Search does not offer itself.
const SEARCH_HREF = '/feature/search';

/**
 * The tools whose name or search words hold the typed text, one row per
 * destination, in the drawer's order. `label` is the name the drawer shows
 * (its catalogue label, or an organization's own menu label); typing that name
 * finds the tool too. An empty query finds no tool.
 */
export function matchingSearchTools(
  groups: readonly HatFunctionGroup[],
  query: string,
  label: (item: HatFunction) => string,
): SearchToolRow[] {
  if (!normalizeFeatureSearch(query)) return [];
  const destinations = new Map<string, HatFunction[]>();
  for (const item of groups.flatMap((group) => group.items)) {
    if (item.href === SEARCH_HREF) continue;
    const entries = destinations.get(item.href) ?? [];
    if (!entries.some((entry) => entry.key === item.key)) entries.push(item);
    destinations.set(item.href, entries);
  }
  const rows: SearchToolRow[] = [];
  for (const [href, entries] of destinations) {
    const shown = entries.find((entry) => !ALIAS_KEYS.has(entry.key)) ?? entries[0];
    if (!shown) continue;
    const title = label(shown);
    const matches = featureNameHolds(title, query) || entries.some((entry) => nativeFeatureMatches(entry, query));
    if (matches) rows.push({ id: `tools:${shown.key}`, scope: 'tools', title, body: '', href });
  }
  return rows;
}

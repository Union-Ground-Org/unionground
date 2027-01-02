// Record #13590, area 4 (docs/contracts/standards-index.md, 2.18): the phone
// apps' menus take each function's id and name from the one function list,
// config/function-map.json, with no second copy.
//
// - Id: a menu row names the function key (or, for a shortcut, the screen) it
//   opens, and the list says which function owns it, so every row must resolve
//   to a function of the list. Group headings are not functions.
// - Name: where a row's English name is the list's name for its function, the
//   source reads it from the list (functionName), never a typed copy. Where a
//   row names its function differently today, which name wins is still open (2.18, 5.6), so the difference is pinned below: when it is settled, change
//   the list or the row and this pin. A row for a page inside a function (a
//   desk's caseload, a coordinator view) is not the function's name.
// The four tab names are read from phoneTabs.ts and app/(tabs)/_layout.tsx as text (its rows
// live inside the component). They stay typed: the tab bar's t() accepts only
// English strings in the apps' copy catalogue, so the type checker proves each
// has Spanish, and a name read from the list is a plain string. This test
// holds each typed tab name to the list instead.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { FEATURE_TITLES } from './featureCatalog';
import { functionIdForAppKey, functionIdForAppRoute, functionName } from './functionMap';
import { MEMBER_FEATURE_GROUPS, MEMBER_WORK_WIDGETS, STAFF_HAT_FUNCTIONS } from './hatFunctions';
import { NATIVE_SHORTCUT_GUIDE } from './nativeShortcutGuide';
import { nativeCatalogLabel } from './nativeUiCopy';
import { notificationPreferencesCopy } from './notificationPreferences';

const source = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

type Row = { where: string; key: string; label: string };

// The screen each shortcut opens (services/nativeQuickActionRoutes.ts).
const SHORTCUT_SCREENS: Readonly<Record<string, string>> = {
  home: '(tabs)/home.tsx',
  // As the list writes them: here Guide is a tab and Messages a pushed screen.
  compass: 'compass.tsx',
  messages: '(tabs)/messages.tsx',
  work: '(tabs)/work.tsx',
};

// Pages inside a function, named for the page and not the function.
const PAGES_INSIDE = new Set([
  'admin-access', 'chapter-invitations', 'chapter-memberships', 'chapters',
  'coordinator-articles', 'coordinator-cases', 'coordinator-deadlines', 'coordinator-funnel',
  'steward-appointments', 'steward-broadcasts', 'steward-caseload', 'steward-email-intake', 'steward-forms', 'steward-messages', 'steward-requests', 'steward-workload',
  'steward-workplace-issues',
]);

// Functions the phone names differently from the list, by list id. The owner
// picked every name on December 10, 2026. Two of the phone's rows still differ and
// wait on him (2.18, 5.6; tooling ledger 1487): the My chapter row (his row 7,
// My union) and the Profile row (Settings). A new difference is his pick again
// and is listed here until he makes it. Regional notices is his settled name
// for the Regional rep's notices row (record #14646 area 3); other
// roles keep Chapter notices.
const NAME_DIFFERENCES: Readonly<Record<string, readonly string[]>> = {
  // This edition's phone names that differ from the website's list.
  tasks: ['Campaign work'],
  'org-structure': ['Workplace structure'],
  'admin-desk': ['Workspace admin'],
  'president-desk': ['Campaign overview'],
  campaigns: ['Issue campaigns'],
  'organization-map': ['Power map'],
  'my-union': ['Campaign hub'],
  'events-desk': ['Meetings & check-in codes'],
  events: ['Upcoming meetings'],
  'profile-settings': ['Profile'], // row 17
};

// Rows of this edition's own menus that the shared list does not hold: the
// organizing desk and the sections of a role's desk, Recognition paths, and the
// three tabs the website has no page for.
const OWN_ROWS = new Set([
  'organizer', 'organizer-cards', 'organizer-committee', 'recognition', 'steward-checkins',
  'advisor-workload', 'advisor-turnout', 'advisor-risks', 'advisor-leadership', 'vp-trend', 'vp-attention', 'vp-leadership', 'vp-priorities',
]);
const OWN_TABS = new Set(['compass', 'campaign', 'account']);

const hatRows = (where: string, items: readonly { key: string; label: string }[]): Row[] => items.map(({ key, label }) => ({ where, key, label }));
const catalogRows: Row[] = Object.entries(FEATURE_TITLES).map(([key, label]) => ({ where: 'featureCatalog FEATURE_TITLES', key, label }));
const hatFunctionRows: Row[] = [
  ...Object.entries(STAFF_HAT_FUNCTIONS).flatMap(([role, items]) => hatRows(`hatFunctions STAFF_HAT_FUNCTIONS.${role}`, items)),
  ...MEMBER_FEATURE_GROUPS.flatMap((group) => hatRows(`hatFunctions MEMBER_FEATURE_GROUPS.${group.key}`, group.items)),
  ...hatRows('hatFunctions MEMBER_WORK_WIDGETS', MEMBER_WORK_WIDGETS),
];
// The tab bar's rows: Android's capsule table and the iPhone tab bar's labels.
const TAB_SOURCE = `${source('./phoneTabs.ts')}\n${source('../../app/(tabs)/_layout.tsx')}`;
const tabLabel = (expression: string): string => {
  const read = expression.match(/^functionName\('([a-z0-9-]+)'\)$/u);
  return read ? functionName(read[1] ?? '') : expression.replace(/^"|"$/gu, '');
};
const tabRows: Row[] = [
  ...[...TAB_SOURCE.matchAll(/\{ name: '([a-z]+)', label: t\(("[^"]+"|functionName\('[a-z0-9-]+'\))\)/gu)]
    .map(([, name, expression]) => ({ where: 'tabs capsule', key: name ?? '', label: tabLabel(expression ?? '') })),
  ...[...TAB_SOURCE.matchAll(/<NativeTabs\.Trigger name="([a-z]+)"[^>]*>[\s\S]*?<NativeTabs\.Trigger\.Label>\{t\(("[^"]+"|functionName\('[a-z0-9-]+'\))\)\}/gu)]
    .map(([, name, expression]) => ({ where: 'tabs native', key: name ?? '', label: tabLabel(expression ?? '') })),
];
const shortcutRows = NATIVE_SHORTCUT_GUIDE.map(({ id, title }) => ({ where: 'nativeShortcutGuide', key: id, label: title }));

function functionOf(row: Row): string | null {
  if (row.where === 'nativeShortcutGuide') return functionIdForAppRoute(SHORTCUT_SCREENS[row.key] ?? '');
  if (row.where.startsWith('tabs ')) return functionIdForAppRoute(`(tabs)/${row.key}.tsx`);
  return functionIdForAppKey(row.key);
}

const ALL_ROWS: Row[] = [...catalogRows, ...hatFunctionRows, ...shortcutRows, ...tabRows];

describe('the phone menus and the function list', () => {

  it('reads every row from somewhere real', () => {
    expect(catalogRows.length).toBeGreaterThan(40);
    expect(hatFunctionRows.length).toBeGreaterThan(50);
    expect(shortcutRows.map((row) => row.key)).toEqual(['home', 'compass', 'messages', 'work']);
    expect(tabRows.map((row) => `${row.where} ${row.key}`)).toEqual([
      'tabs capsule home', 'tabs capsule work', 'tabs capsule compass', 'tabs capsule campaign', 'tabs capsule account',
      'tabs native home', 'tabs native work', 'tabs native compass', 'tabs native campaign', 'tabs native account',
    ]);
  });

  it('resolves every menu row to a function of the list', () => {
    const unresolved = ALL_ROWS.filter((row) => functionOf(row) === null && !(row.where.startsWith('tabs ') ? OWN_TABS : OWN_ROWS).has(row.key)).map((row) => `${row.where}: ${row.key}`);
    expect(unresolved).toEqual([]);
  });

  it('names every function as the list does, or as pinned until one name is chosen', () => {
    const unpinned: string[] = [];
    const seen = new Map<string, Set<string>>();
    for (const row of ALL_ROWS) {
      const id = functionOf(row);
      if (!id || PAGES_INSIDE.has(row.key)) continue;
      if (row.label === functionName(id)) continue;
      if (!NAME_DIFFERENCES[id]?.includes(row.label)) unpinned.push(`${row.where}: ${row.key} "${row.label}" for ${id} ("${functionName(id)}")`);
      if (!seen.has(id)) seen.set(id, new Set());
      seen.get(id)?.add(row.label);
    }
    expect(unpinned).toEqual([]);
    // A pin that no row uses any more is dropped, so the list stays the open choices.
    const stale = Object.entries(NAME_DIFFERENCES).flatMap(([id, names]) => names.filter((name) => !seen.get(id)?.has(name)).map((name) => `${id} "${name}"`));
    expect(stale).toEqual([]);
  });

  it('reads a shared name from the list instead of typing it again', () => {
    const catalog = source('./featureCatalog.ts');
    const hats = source('./hatFunctions.ts');
    const guide = source('./nativeShortcutGuide.ts');
    const typed: string[] = [];
    for (const row of ALL_ROWS) {
      const id = functionOf(row);
      if (!id || row.label !== functionName(id)) continue;
      const literal = row.label.replaceAll("'", "\\'");
      if (row.where.startsWith('featureCatalog') && new RegExp(`^\\s+'?${row.key}'?: '${literal}',`, 'mu').test(catalog)) typed.push(`${row.where}: ${row.key}`);
      if (row.where.startsWith('hatFunctions') && hats.includes(`key: '${row.key}', label: '${literal}'`)) typed.push(`${row.where}: ${row.key}`);
      if (row.where === 'nativeShortcutGuide' && guide.includes(`title: '${literal}'`)) typed.push(`${row.where}: ${row.key}`);
    }
    expect(typed).toEqual([]);
  });

  it('refuses an id the list does not have', () => {
    expect(() => functionName('no-such-function')).toThrow(/no function "no-such-function"/);
    expect(functionIdForAppKey('no-such-key')).toBeNull();
    expect(functionIdForAppRoute('no-such-screen.tsx')).toBeNull();
  });
});

// #13701: a notification switch that belongs to a function is
// named as that function's row is, in both languages, so a rename of the
// function reaches the switch too (Tasks, not "Chapter tasks").
describe('notification switches named for a function', () => {
  const switchTopics: readonly ('tasks' | 'workload')[] = ['tasks', 'workload'];
  it.each(switchTopics)('names the %s switch as its function row, in English and Spanish', (topic) => {
    expect(notificationPreferencesCopy.en.topics[topic]).toBe(FEATURE_TITLES[topic]);
    expect(notificationPreferencesCopy.es.topics[topic]).toBe(nativeCatalogLabel('es', FEATURE_TITLES[topic]));
  });

  it('calls the Tasks switch by the name of the Campaign work row', () => {
    expect(notificationPreferencesCopy.en.topics.tasks).toBe('Campaign work');
    expect(notificationPreferencesCopy.es.topics.tasks).toBe(nativeCatalogLabel('es', 'Campaign work'));
  });
});

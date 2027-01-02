// @vitest-environment jsdom
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { URL as NodeURL, fileURLToPath } from 'node:url';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { FEATURE_KEYS } from './featureCatalog';
import {
  SCREEN_ID_PATTERN, SCREEN_ROUTES, UNKNOWN_SCREEN_ID, currentScreenId, featureScreenId, noteScreenPath,
  resetScreenIdsForTests, screenIdForPath, screenIdForSupport, useSupportScreenId,
} from './screenIds';

// REQ-UNIONGROUND-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
// (#12625, part 1): every phone screen has one stable screen id.
const appDirectory = fileURLToPath(new NodeURL('../../app', import.meta.url));

function routeFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return routeFiles(path);
    return /\.tsx$/.test(name) && !name.startsWith('_') && !name.startsWith('+') ? [path] : [];
  });
}

function routeOf(file: string): string {
  return relative(appDirectory, file)
    .replace(/\.tsx$/, '')
    .split('/')
    .filter((segment) => !/^\(.*\)$/.test(segment))
    .join('/')
    .replace(/(^|\/)index$/, '');
}

afterEach(() => { resetScreenIdsForTests(); });

// Ids people may already have read out to support. A renamed feature key or
// route changes an id; change this list only on purpose (#12634).
const PINNED_FEATURE_SCREEN_IDS = [
  'p.voting', 'p.rewards', 'p.cases', 'p.forms', 'p.workload', 'p.numbers', 'p.appointments',
  'p.steward-appointments', 'p.steward-caseload', 'p.steward-requests', 'p.steward-forms',
  'p.steward-broadcasts', 'p.chapter-notices', 'p.chapter-invitations', 'p.rights', 'p.member-support',
  'p.chapter', 'p.voice', 'p.events', 'p.search', 'p.steward', 'p.coordinator', 'p.advisor', 'p.admin',
  'p.vp', 'p.events-desk', 'p.campaigns', 'p.tasks', 'p.chapters', 'p.chapter-health', 'p.partners',
  'p.chapter-memberships', 'p.pay', 'p.integrations', 'p.operations', 'p.analytics',
  'p.organization-map', 'p.actions', 'p.qa', 'p.org-structure',
];

describe('phone screen ids', () => {

  it('keeps every feature screen id people may already have quoted', () => {
    const current = new Set(FEATURE_KEYS.map(featureScreenId));
    expect(PINNED_FEATURE_SCREEN_IDS.filter((id) => !current.has(id))).toEqual([]);
  });
  it('names every route file under app/, and lists no route that has no file', () => {
    const files = routeFiles(appDirectory).map(routeOf).sort();
    expect(SCREEN_ROUTES.map(([route]) => route).sort()).toEqual(files);
  });

  it('reads Expo Router paths, dropping groups, queries and route parameters', () => {
    expect(screenIdForPath('/')).toBe('p.start');
    expect(screenIdForPath('/(tabs)/campaign')).toBe('p.campaign');
    expect(screenIdForPath('/recognition')).toBe('p.recognition');
    expect(screenIdForPath('/issue/2f1c')).toBe('p.case');
    expect(screenIdForPath('/feature/steward-caseload?from=home')).toBe('p.steward-caseload');
    expect(screenIdForPath('/feature/not-a-feature')).toBe('p.feature');
    expect(screenIdForPath('/conversation/7d1e')).toBe('p.conversation');
    expect(screenIdForPath('/no/such/screen')).toBe(UNKNOWN_SCREEN_ID);
  });

  it('gives every route and feature screen a well-formed id no other screen shares', () => {
    const ids = [...SCREEN_ROUTES.map(([, id]) => id), ...FEATURE_KEYS.map(featureScreenId), UNKNOWN_SCREEN_ID];
    for (const id of ids) expect(id).toMatch(SCREEN_ID_PATTERN);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps the screen before Account for the Help row', () => {
    expect(screenIdForSupport()).toBeNull();
    noteScreenPath('/feature/cases');
    expect(screenIdForSupport()).toBe('p.cases');
    noteScreenPath('/account');
    noteScreenPath('/account');
    expect(currentScreenId()).toBe('p.account');
    expect(screenIdForSupport()).toBe('p.cases');
  });

  it('keeps the Help row on the screen the person came from while Account opens pages on top of itself', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const seen: Array<string | null> = [];
    function HelpRow({ tick }: { tick: number }) {
      seen.push(useSupportScreenId());
      return createElement('span', null, String(tick));
    }
    noteScreenPath('/feature/cases');
    const root = createRoot(document.createElement('div'));
    act(() => { root.render(createElement(HelpRow, { tick: 0 })); });
    noteScreenPath('/account');
    noteScreenPath('/legal/privacy');
    noteScreenPath('/account');
    expect(screenIdForSupport()).toBe('p.legal');
    act(() => { root.render(createElement(HelpRow, { tick: 1 })); });
    act(() => { root.unmount(); });
    expect(seen).toEqual(['p.cases', 'p.cases']);
  });
});

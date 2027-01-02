// Record #14728: the phone's main Search finds a tool by its name or the All
// features drawer's own search words, only for the role and chapter that can
// open it, one row per destination.
import { describe, expect, it } from 'vitest';

import { matchingSearchTools, searchableToolGroups } from './searchTools';
import { featureGroupsForRoles, type HatFunction } from '../lib/hatFunctions';
import { nativeCatalogLabel } from '../lib/nativeUiCopy';
import { withMyCampaignGroup, withoutDuesGroups } from '../lib/hatFunctions';

const english = (item: HatFunction) => item.label;
const spanish = (item: HatFunction) => nativeCatalogLabel('es', item.label);
const keys = (groups: ReturnType<typeof searchableToolGroups>, query: string, label = english) =>
  matchingSearchTools(groups, query, label).map((row) => row.id);

const member = searchableToolGroups([]);

describe('Search finds tools', () => {

  it('uses the drawer’s own groups for a role', () => {
    expect(searchableToolGroups(['steward'], [], false, false)).toEqual(withMyCampaignGroup(withoutDuesGroups(featureGroupsForRoles(['steward'], [], false), false)));
  });

  it.each(['survey', 'Surveys', 'poll', 'encuesta', 'Encuestas', 'sondeo', 'Votes'])('finds Votes for %s', (query) => {
    expect(keys(member, query)).toContain('tools:voting');
  });

  it.each(['notices', 'Notifications', 'notificaciones', 'activity'])('finds Notifications for %s', (query) => {
    expect(keys(member, query)).toContain('tools:notifications');
  });

  it('finds a tool by the name the drawer shows in Spanish, accents folded', () => {
    expect(keys(member, 'votacion', spanish)).toContain('tools:voting');
    expect(matchingSearchTools(member, 'encuesta', spanish).find((row) => row.id === 'tools:voting')).toEqual({
      id: 'tools:voting', scope: 'tools', title: nativeCatalogLabel('es', 'Votes'), body: '', href: '/feature/voting',
    });
  });

  it('never lists a tool the role cannot open', () => {
    // Steward casework is a steward desk; a member has no row for it.
    expect(keys(searchableToolGroups(['steward']), 'committee desk')).toContain('tools:steward');
    expect(keys(member, 'committee desk')).toEqual([]);
    // A chapter admin's events desk is not on an organization admin's list.
    expect(keys(searchableToolGroups(['admin']), 'check-in codes')).toEqual(['tools:admin-events']);
    expect(keys(searchableToolGroups([], ['admin']), 'check-in codes')).toEqual([]);
  });

  it('drops Dues where the organization runs no dues, as the drawer does', () => {
    const dues = (runsDues: boolean | null) => searchableToolGroups([], [], false, runsDues).flatMap((group) => group.items).filter((item) => item.key === 'dues');
    expect(dues(null).length).toBe(dues(true).length);
    expect(dues(false)).toEqual([]);
  });

  it('lists each destination once, under the name the drawer shows', () => {
    const rows = matchingSearchTools(member, 'account', english);
    const hrefs = rows.map((row) => row.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(rows.map((row) => row.id)).not.toContain('tools:profile');
  });

  it('does not offer Search itself, and finds nothing for an empty or unknown word', () => {
    expect(matchingSearchTools(member, 'search', english).map((row) => row.href)).not.toContain('/feature/search');
    expect(keys(member, '   ')).toEqual([]);
    expect(keys(member, 'zzqx')).toEqual([]);
  });

  it('keeps the drawer’s order', () => {
    const all = member.flatMap((group) => group.items).map((item) => `tools:${item.key}`);
    const found = keys(member, 'o');
    expect(found).toEqual(all.filter((key) => found.includes(key)));
  });
});

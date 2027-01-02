// BUG-UG-NATIVE-FEATURE-SEARCH-MISSES-EXISTING-FEATURES-20261111: the
// terms people searched All features for in the Nov 8-10 campaign, each found
// on the deck they used.
import { describe, expect, it } from 'vitest';
import { featureGroupsForHat, featureMatchesSearch, MEMBER_FEATURE_GROUPS, normalizeFeatureSearch, STAFF_HAT_FUNCTIONS, withMyCampaignGroup } from './hatFunctions';
import type { HatFunctionGroup } from './hatFunctions';
import { featureGroupsForRoles } from './hatFunctions';

function search(groups: HatFunctionGroup[], query: string): string[] {
  return groups.flatMap((group) => group.items).filter((item) => featureMatchesSearch(item, query)).map((item) => item.key);
}

const memberDeck = withMyCampaignGroup(MEMBER_FEATURE_GROUPS);
const stewardDeck = withMyCampaignGroup(featureGroupsForHat('steward'));

describe('All tools search', () => {
  it.each([
    ['Org structure', 'my-campaign'],
    ['Compass', 'rights'],
    ['notice', 'notifications'],
    ['Activity', 'notifications'],
    ['Sign out', 'settings'],
    ['Account', 'settings'],
    ['Notifications', 'notifications'],
    ['Settings', 'settings'],
  ])('finds %s on the worker deck', (query, key) => {
    expect(search(memberDeck, query)).toContain(key);
  });

  // #13579 area 3: the Campaign tasks row is retired (its tasks are My work's
  // Campaign view), so no deck row answers to its old names.
  it.each(['Tasks', 'task', 'TASK '])('finds Campaign work for %s on a staff deck', (query) => {
    expect(search(stewardDeck, query)).toContain('tasks');
  });

  it.each(['Check-in codes', 'códigos de registro'])('finds the campaign Admin Meetings desk for %s', (query) => {
    expect(search(featureGroupsForRoles(['admin']), query)).toEqual(['admin-events']);
    expect(search(featureGroupsForRoles([], ['admin']), query)).toEqual([]);
  });

  it('still matches by label, ignores case and keeps every row for an empty query', () => {
    expect(search(memberDeck, 'ORGANIZING ri')).toEqual(['rights']);
    expect(search(memberDeck, '   ')).toHaveLength(memberDeck.flatMap((group) => group.items).length);
  });

  it('adds no destination the deck does not already list', () => {
    // A member deck has no chapter-work board.
    expect(search(memberDeck, 'tasks')).toEqual([]);
    expect(search(memberDeck, 'zzz')).toEqual([]);
  });

  // #13701: the Spanish names these rows had before December 10, 2026 still find
  // them, as the new names do.
  it.each([
    ['Herramientas salariales', 'pay'],
    ['Estadisticas de la organizacion', 'analytics'],
    ['Resumen de liderazgo', 'vp'],
    ['Campaign health', 'vp'],
    ['Salud de la campana', 'vp'],
    ['Campaign health', 'advisor'],
    ['Salud de la campaña', 'advisor'],
  ])('finds %s by its earlier or current Spanish name', (query, key) => {
    const everyRow: HatFunctionGroup[] = [...memberDeck, { key: 'staff', label: 'Staff', items: Object.values(STAFF_HAT_FUNCTIONS).flat() }];
    expect(search(everyRow, query)).toContain(key);
  });

  it('folds accents, issue and spacing', () => {
    expect(normalizeFeatureSearch('  Acción   Cívica ')).toBe('accion civica');
  });
});

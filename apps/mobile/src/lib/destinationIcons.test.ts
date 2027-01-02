// UX-UNIONGROUND-AUDIT-APPS-ICON-INCONSISTENT-20261207 (#12863): one icon per
// destination, the same on every surface that offers it.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@expo/vector-icons', () => ({ Ionicons: { glyphMap: {} } }));

const { DESTINATION_ICONS, destinationIcon } = await import('./destinationIcons');
const { NATIVE_DESTINATIONS } = await import('./navUsageShared');

// Two hrefs for one destination, and one desk that two hats open under
// different paths, may share a glyph; nothing else may.
const SAME_DESTINATION = [['/feature/advisor', '/feature/vp']];

describe('the destination icon map', () => {

  it('gives no two destinations the same glyph', () => {
    const owners = new Map<string, string[]>();
    for (const [href, icon] of Object.entries(DESTINATION_ICONS)) owners.set(icon, [...(owners.get(icon) ?? []), href]);
    const shared = [...owners.values()].filter((hrefs) => hrefs.length > 1);
    const sorted = (hrefs: string[]) => [...hrefs].sort().join(' ');
    expect(shared.map(sorted).sort()).toEqual(SAME_DESTINATION.map(sorted).sort());
  });

  it('uses outline glyphs only, one stroke weight', () => {
    for (const icon of Object.values(DESTINATION_ICONS)) expect(icon).toMatch(/-outline$/u);
  });

  it('draws Most used with the same icon as every other surface', () => {
    for (const destination of NATIVE_DESTINATIONS) {
      expect(destination.icon, destination.href).toBe(destinationIcon(destination.href, destination.icon));
    }
    expect(NATIVE_DESTINATIONS.find((entry) => entry.key === 'account')?.icon).toBe('person-circle-outline');
  });

  it('keeps a query view distinct and falls back for a desk with several views', () => {
    expect(destinationIcon('/seniority?view=bids', 'briefcase-outline')).not.toBe(destinationIcon('/seniority', 'briefcase-outline'));
    expect(destinationIcon('/messages?show=steward', 'mail-outline')).toBe('chatbubbles-outline');
    expect(destinationIcon('/feature/coordinator', 'time-outline')).toBe('time-outline');
  });
});

import { describe, expect, it } from 'vitest';

import { STAFF_DESK_HATS, isSameDeskSection, type StaffDeskHat } from '../features/deskJump';
import { STAFF_HAT_FUNCTIONS, featureGroupsForRoles, workItemsForRoles, type LiveStaffRole } from './hatFunctions';
import { nativeCatalogLabel } from './nativeUiCopy';

// UX-UG-NATIVE-DESK-SECTION-ROWS-REOPEN-THEIR-DESK-20261111 (follow-up to #8232):
// twelve drawer rows named a desk section but only reopened their own desk.
// This edition leaves out contract articles, so eleven of them exist here.
const COORDINATOR_SECTIONS = ['coordinator-cases', 'coordinator-deadlines', 'coordinator-funnel'];

const drawerItems = (chapterRoles: StaffDeskHat[], organizationRoles: StaffDeskHat[] = []) =>
  featureGroupsForRoles(chapterRoles, organizationRoles).flatMap((group) => group.items);

describe('live drawer leaves out rows that only reopen their own desk', () => {
  it.each(STAFF_DESK_HATS)('no %s drawer row except the desk itself opens that desk', (hat) => {
    const scopes: [StaffDeskHat[], StaffDeskHat[]][] = [[[hat], []], [[], [hat]], [[hat], [hat]]];
    for (const [chapterRoles, organizationRoles] of scopes) {
      const items = drawerItems(chapterRoles, organizationRoles);
      const sameDesk = items.filter((item) => STAFF_DESK_HATS.some((desk) => isSameDeskSection(item, desk)));
      expect(sameDesk.map((item) => item.key), `${hat} ${JSON.stringify([chapterRoles, organizationRoles])}`).toEqual([]);
    }
  });

  it('describes the contents of the campaign lead desk in its drawer shortcut', () => {
    const blurb = drawerItems(['coordinator']).find((item) => item.key === 'coordinator')?.blurb?.toLowerCase() ?? '';
    for (const part of ['active issues', 'upcoming deadlines']) expect(blurb).toContain(part);
    for (const part of ['escalation funnel', 'article cited']) expect(blurb).not.toContain(part);
  });
});

// #12824 (android-vp-045): the drawer filed the elected President's desks
// under "Staff desks"; the section is "Your desks" for every staff hat.
describe('the drawer desk section label', () => {

  it.each<LiveStaffRole>(['vp', 'steward'])('is "Your desks" for %s', (hat) => {
    const section = featureGroupsForRoles([hat]).find((group) => group.key === 'staff');
    expect(section?.label).toBe('Organizing desks');
  });

  it('reads in Spanish', () => {
    const spanish = nativeCatalogLabel('es', 'Your desks');
    expect(spanish).toBe('Tus áreas de trabajo');
    expect(spanish).not.toBe('Your desks');
  });
});

// The advisor and campaign chair sections; the campaign lead's Issues row has a screen of its own here.
const REMOVED: Record<'coordinator' | 'advisor' | 'vp', readonly string[]> = {
  coordinator: ['coordinator-deadlines', 'coordinator-funnel'],
  advisor: ['advisor-workload', 'advisor-turnout', 'advisor-risks', 'advisor-leadership'],
  vp: ['vp-trend', 'vp-attention', 'vp-leadership', 'vp-events'],
};

describe('the rows that only reopened their own desk', () => {
  it.each(Object.entries(REMOVED))('removes the %s section rows and keeps the desk row', (hat, keys) => {
    const keysInDrawer = drawerItems([hat as keyof typeof REMOVED]).map((item) => item.key);
    for (const key of keys) expect(keysInDrawer).not.toContain(key);
    expect(keysInDrawer).toContain(hat);
  });

  it('removes exactly these ten rows: rows with a screen of their own stay', () => {
    const removed = STAFF_DESK_HATS.flatMap((hat) => STAFF_HAT_FUNCTIONS[hat].filter((item) => isSameDeskSection(item, hat)).map((item) => item.key));
    expect(removed.sort()).toEqual(Object.values(REMOVED).flat().sort());
    expect(drawerItems(['vp']).map((item) => item.key)).toContain('vp-priorities');
    expect(drawerItems(['admin']).map((item) => item.key)).toEqual(expect.arrayContaining(['admin-access', 'admin-events']));
    expect(drawerItems(['steward']).map((item) => item.key)).toEqual(expect.arrayContaining(['steward-caseload', 'steward-requests', 'steward-forms', 'steward-broadcasts']));
  });

  it('keeps the rows for the desk screen, whose section labels and counts still use them', () => {
    for (const [hat, keys] of Object.entries(REMOVED)) {
      expect(STAFF_HAT_FUNCTIONS[hat as keyof typeof REMOVED].map((item) => item.key)).toEqual(expect.arrayContaining([...keys]));
    }
  });
});

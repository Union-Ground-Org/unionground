import { describe, expect, it } from 'vitest';

import { chapterHealthMembershipGrants, chapterMembershipRoleGrants, deriveLiveStaffRoles, explicitLiveStaffHat, hatFunctionBlurb, narrowLiveStaffRoles, selectableLiveStaffRoles, featureGroupsForRoles, MEMBER_FEATURE_GROUPS, MEMBER_HAT_FUNCTIONS, MEMBER_WORK_WIDGETS, STAFF_HAT_FUNCTIONS, WORK_WIDGET_KEYS, workItemsForRoles } from './hatFunctions';
import type { HatFunction, LiveStaffRole, LiveStaffScopeInput } from './hatFunctions';
import { canOpenFeature, FEATURE_TITLES } from './featureCatalog';
import { compareLabels } from './compareText';
import { nativeCatalogLabel } from './nativeUiCopy';
import type { PreviewHatKey } from '../data/preview';
import { applyWidgetLayout, featureGroupsForHat, functionsForHat, moveVisibleWidgetKey, moveWidgetKey, rightPaneKindForHat, toggleWidgetHidden, withMyCampaignGroup, workItemsForHat } from './hatFunctions';

type RoleScopes = readonly [readonly LiveStaffRole[], readonly LiveStaffRole[]];
const presidentScopes: RoleScopes[] = [[['vp'], []], [[], ['vp']]];
const healthHats: LiveStaffRole[] = ['advisor', 'vp'];
// Each desk's own name; the shared
// health portfolio is Chapter health.
const DESK_NAMES: Record<'en' | 'es', Record<string, string>> = {
  en: { advisor: 'Advisor desk', vp: 'Campaign overview' },
  es: { advisor: 'Escritorio de asesoría', vp: 'Panorama de liderazgo' },
};
const leadershipCopy: ['en' | 'es', string, string, string, string, string, string][] = [
  ['en', 'Campaign health', 'Your own campaign\'s health scores and coaching notes first, and where you record a measurement.', 'Meetings', 'See upcoming meetings and your RSVP status.', 'Campaigns', 'See vote and pulse campaigns you can manage.'],
  ['es', 'Salud de la campaña', 'Primero las puntuaciones de salud y las notas de acompañamiento de tu propio campaña, y el lugar para registrar una medición.', 'Reuniones', 'Consulta las próximas reuniones y tu confirmación de asistencia.', 'Campañas', 'Consulta las votaciones y encuestas rápidas que puedes gestionar.'],
];


describe('desktop hat function parity', () => {
  it('puts Guide and My campaign first in All tools without changing the authorized destination groups', () => {
    const hats: PreviewHatKey[] = ['member', 'organizer', 'steward', 'coordinator', 'advisor', 'admin', 'vp'];
    const sources = [
      ...hats.map(featureGroupsForHat),
      featureGroupsForRoles([]), featureGroupsForRoles(['steward']), featureGroupsForRoles([], ['admin']),
    ];
    for (const source of sources) {
      const groups = withMyCampaignGroup(source);
      expect(groups[0]).toEqual({ key: 'compass', label: 'Guide', items: [{ key: 'compass', label: 'Ask the Guide', href: '/compass', icon: 'compass' }] });
      expect(groups[1]).toEqual({ key: 'my-campaign', label: 'My campaign', items: [{ key: 'my-campaign', label: 'Campaign', href: '/campaign', icon: 'people' }] });
      expect(groups.slice(2)).toEqual(source);
    }
  });

  it('lists the desktop worker rail on the left card, grouped like the site', () => {
    expect(MEMBER_FEATURE_GROUPS.map((group) => group.key)).toEqual(['me', 'union', 'account']);
    expect(functionsForHat('member').map((item) => item.label)).toEqual(MEMBER_HAT_FUNCTIONS.map((item) => item.label));
    expect(functionsForHat(null)).toEqual(MEMBER_HAT_FUNCTIONS);
    expect(MEMBER_HAT_FUNCTIONS.map((item) => item.label)).toEqual([
      'My issues',
      'Messages',
      'One-on-ones',
      'Forms',
      'Workplace log',
      'My reports',
      'Pay tools',
      'Voting',
      'Contributions',
      'Organizing rights',
      'Worker support',
      'My campaign',
      'Meetings',
      'Be heard',
      'Worker questions',
      'Recognition paths',
      'Collective actions',
      'Search',
      'Notifications',
      'Profile',
      'Settings',
    ]);
    // Existing-union destinations never reach a worker.
    for (const label of ['Dues', 'Find a chapter', 'My cases', 'Know your rights']) {
      expect(MEMBER_HAT_FUNCTIONS.map((item) => item.label)).not.toContain(label);
    }
  });

  it('matches the site Work card widgets for workers', () => {
    expect(WORK_WIDGET_KEYS).toEqual(['messages', 'cases', 'appointments', 'forms', 'workload', 'numbers', 'actions']);
    expect(workItemsForHat('member').map((item) => item.key)).toEqual(WORK_WIDGET_KEYS);
    expect(MEMBER_WORK_WIDGETS.map((item) => item.label)).toEqual([
      'Messages',
      'My issues',
      'One-on-ones',
      'Forms',
      'Workplace log',
      'My reports',
      'Collective actions',
    ]);
  });

  it('lists the desktop rail functions for every staff hat', () => {
    expect(STAFF_HAT_FUNCTIONS.steward.map((item) => item.label)).toEqual([
      'Committee desk',
      'Your issues',
      'Worker requests',
      'One-on-one desk',
      'Forms review',
      'Committee messages',
      'Scan check-ins',
      'Broadcasts',
      // #14665 area 1: the Steward desk's Workload intelligence.
      'Workload intelligence',
      // #14666 S3: the workplace issue tracker, held until released.
      'Workplace issues',
      'Email intake',
      'Workplace log',
      'Worker questions',
      'Organization analytics',
      // The shared campaign block, then the organization-wide map and agreements.
      'Campaign work',
      'Recognition paths',
      'Campaign hub',
      'Meetings desk',
      'Issue campaigns',
      'Collective actions',
      'Power map',
      'Campaign agreements',
    ]);
    expect(STAFF_HAT_FUNCTIONS.coordinator).toHaveLength(16);
    expect(STAFF_HAT_FUNCTIONS.coordinator.some((item) => item.key === 'coordinator-people' && item.href === '/feature/coordinator-people')).toBe(true);
    expect(STAFF_HAT_FUNCTIONS.advisor).toHaveLength(16);
    // Four Admin rows that opened Chapter admin without their content left the
    // list (#7874).
    // Chapter notices (#9099 part 2) and Invitations (#9099 part 4) joined
    // the Admin and President lists; Organization groups (#9491) joined Admin.
    expect(STAFF_HAT_FUNCTIONS.admin).toHaveLength(19);
    expect(STAFF_HAT_FUNCTIONS.vp).toHaveLength(20);
    expect(STAFF_HAT_FUNCTIONS.admin.some((item) => item.key === 'integrations')).toBe(true);
    expect(STAFF_HAT_FUNCTIONS.vp.some((item) => item.key === 'integrations')).toBe(true);
    expect(STAFF_HAT_FUNCTIONS.steward.some((item) => item.key === 'integrations')).toBe(false);
    expect(STAFF_HAT_FUNCTIONS.admin.some((item) => item.key === 'operations')).toBe(true);
    expect(STAFF_HAT_FUNCTIONS.vp.some((item) => item.key === 'operations')).toBe(false);
    expect(STAFF_HAT_FUNCTIONS.admin.some((item) => item.key === 'organization-groups')).toBe(true);
    expect(STAFF_HAT_FUNCTIONS.vp.some((item) => item.key === 'organization-groups')).toBe(false);
  });

  it('gives the Advisor desk and shared health portfolio distinct accessible labels', () => {
    const advisorItems = STAFF_HAT_FUNCTIONS.advisor.filter((item) => item.key === 'advisor' || item.key === 'chapter-health');
    expect(advisorItems.map((item) => [item.label, item.href])).toEqual([
      ['Campaign health', '/feature/advisor'],
      ['Health portfolio', '/feature/chapter-health'],
    ]);
    expect(new Set(advisorItems.map((item) => item.label)).size).toBe(advisorItems.length);
  });

  it('projects only one unambiguous server-confirmed live staff identity', () => {
    const liveGroups = featureGroupsForRoles(['admin']);
    const liveItems = liveGroups.flatMap((group) => group.items);
    expect(liveItems.some((item) => item.key === 'voting')).toBe(true);
    expect(liveItems.some((item) => item.key === 'admin')).toBe(true);
    expect(liveItems.filter((item) => item.key === 'tasks')).toHaveLength(1);
    expect(workItemsForRoles(['admin']).filter((item) => item.key === 'tasks')).toHaveLength(1);
    expect(featureGroupsForRoles(['admin', 'steward'])).toEqual(MEMBER_FEATURE_GROUPS);
    expect(workItemsForRoles(['admin', 'steward'])).toEqual(MEMBER_WORK_WIDGETS);
    expect(explicitLiveStaffHat(['admin'])).toBe('admin');
    expect(explicitLiveStaffHat(['admin', 'steward'])).toBeNull();
    expect(explicitLiveStaffHat([])).toBeNull();
    expect(explicitLiveStaffHat(['nonsense'])).toBeNull();
    expect(explicitLiveStaffHat(['admin', 'admin'])).toBe('admin');
    expect(explicitLiveStaffHat(['admin', 'vp'])).toBeNull();
    expect(featureGroupsForRoles([])).toEqual(MEMBER_FEATURE_GROUPS);
    const organizationOnly = featureGroupsForRoles([], ['advisor']).flatMap((group) => group.items);
    expect(organizationOnly.some((item) => item.key === 'chapter-health')).toBe(true);
    expect(organizationOnly.some((item) => item.key === 'tasks')).toBe(false);
    expect(organizationOnly.some((item) => item.key === 'partners')).toBe(false);
    expect(workItemsForRoles([], ['admin']).some((item) => item.key === 'operations')).toBe(true);
    expect(workItemsForRoles([], ['admin']).some((item) => item.key === 'tasks')).toBe(false);
  });

  // An organization-scoped administrator is the user class the two chapter
  // verification RPCs authorize. Live navigation must carry them to the
  // destinations that hold those decisions — Admin desk, Chapter agreements,
  // Chapter memberships — instead of leaving a typed deep link as the only
  // way in. `admin-events` stays out: it opens the chapter Events desk.
  it('carries an organization-scoped administrator to the destinations their decisions live on', () => {
    const organizationAdmin = featureGroupsForRoles([], ['admin']).flatMap((group) => group.items);
    for (const key of ['admin', 'admin-access', 'partners', 'chapter-memberships', 'operations', 'organization-groups']) {
      expect(organizationAdmin.some((item) => item.key === key)).toBe(true);
    }
    for (const key of ['admin-events', 'tasks', 'events-desk', 'campaigns']) {
      expect(organizationAdmin.some((item) => item.key === key)).toBe(false);
    }
    for (const adminItems of [workItemsForRoles(['admin']), workItemsForRoles([], ['admin'])]) {
      expect(adminItems.filter((item) => item.href === '/feature/chapter-memberships').map((item) => item.label)).toEqual(['Campaign memberships']);
    }
    // The widening is the Admin hat's alone.
    const organizationAdvisor = featureGroupsForRoles([], ['advisor']).flatMap((group) => group.items);
    expect(organizationAdvisor.some((item) => item.key === 'partners')).toBe(false);
    // A chapter-scoped administrator keeps every destination they had.
    const chapterAdmin = featureGroupsForRoles(['admin']).flatMap((group) => group.items);
    for (const key of ['admin', 'admin-events', 'partners', 'chapter-memberships']) {
      expect(chapterAdmin.some((item) => item.key === key)).toBe(true);
    }
    expect(chapterAdmin.some((item) => item.key === 'operations')).toBe(false);
    expect(chapterAdmin.some((item) => item.key === 'organization-groups')).toBe(false);
  });

  it.each<[LiveStaffRole, 'chapter-notices' | 'chapter-invitations', boolean]>([
    ['admin', 'chapter-notices', true],
    ['admin', 'chapter-invitations', true],
    ['vp', 'chapter-notices', true],
    ['vp', 'chapter-invitations', true],
    ['advisor', 'chapter-notices', false],
    ['advisor', 'chapter-invitations', false],
  ])('matches the %s organization-only route gate for %s', (role, key, allowed) => {
    const groups = featureGroupsForRoles([], [role]).flatMap((group) => group.items);
    const work = workItemsForRoles([], [role]);

    expect(canOpenFeature('authenticated', key, [], [role])).toBe(allowed);
    for (const surface of [groups, work]) {
      expect(surface.filter((item) => item.key === key).map((item) => item.href))
        .toEqual(allowed ? [`/feature/${key}`] : []);
    }
  });

  it('keeps desk sections on their desk instead of aliasing worker surfaces', () => {
    const href = (hat: keyof typeof STAFF_HAT_FUNCTIONS, key: string) =>
      STAFF_HAT_FUNCTIONS[hat].find((item) => item.key === key)?.href;
    expect(href('steward', 'steward-caseload')).toBe('/feature/steward-caseload');
    expect(href('steward', 'steward-requests')).toBe('/feature/steward-requests');
    expect(href('steward', 'steward-forms')).toBe('/feature/steward-forms');
    expect(href('steward', 'steward-broadcasts')).toBe('/feature/steward-broadcasts');
    expect(href('steward', 'steward-forms')).not.toBe('/feature/forms');
    expect(href('steward', 'steward-broadcasts')).not.toBe('/feature/voice');
    expect(href('advisor', 'advisor-turnout')).toBe('/feature/advisor');
    expect(href('advisor', 'advisor-workload')).toBe('/feature/advisor');
    expect(href('vp', 'vp-events')).toBe('/feature/vp');
    // Same-system-staff-side and shared-tool sections keep their destinations.
    expect(href('steward', 'steward-messages')).toBe('/messages?show=steward');
    expect(href('steward', 'steward-checkins')).toBe('/feature/events-desk');
    expect(href('admin', 'admin-events')).toBe('/feature/events-desk');
    expect(href('vp', 'vp-priorities')).toBe('/feature/campaigns');
  });

  it('exposes Dues on no hat', () => {
    const everyHat: Parameters<typeof functionsForHat>[0][] = [null, 'member', 'organizer', 'steward', 'coordinator', 'advisor', 'admin', 'vp'];
    for (const hat of everyHat) {
      expect(functionsForHat(hat).filter((item) => item.key === 'dues'), String(hat)).toHaveLength(0);
    }
    expect(featureGroupsForRoles(['admin']).flatMap((group) => group.items).filter((item) => item.key === 'dues')).toHaveLength(0);
  });

  it('gives the Guide to workers and a customizable work pane to every organizing hat', () => {
    expect(rightPaneKindForHat('member')).toBe('compass');
    expect(rightPaneKindForHat(null)).toBe('compass');
    expect(rightPaneKindForHat('organizer')).toBe('work');
    expect(rightPaneKindForHat('steward')).toBe('work');
    expect(rightPaneKindForHat('coordinator')).toBe('work');
    expect(rightPaneKindForHat('advisor')).toBe('work');
    expect(rightPaneKindForHat('admin')).toBe('work');
    expect(rightPaneKindForHat('vp')).toBe('work');
  });

  it('reorders and hides staff work widgets without dropping the catalog', () => {
    const catalog = STAFF_HAT_FUNCTIONS.steward;
    const moved = moveWidgetKey(catalog.map((item) => item.key), 'steward-forms', -1);
    expect(moved[moved.indexOf('steward-forms') + 1]).toBe('steward-appointments');
    const hidden = toggleWidgetHidden({ order: moved, hidden: [] }, catalog, 'steward-broadcasts');
    const visible = applyWidgetLayout(catalog, hidden);
    expect(visible.map((item) => item.key)).not.toContain('steward-broadcasts');
    expect(visible[0]?.key).toBe('steward');
    const restored = applyWidgetLayout(catalog, toggleWidgetHidden(hidden, catalog, 'steward-broadcasts'));
    expect(restored).toHaveLength(catalog.length);
  });

  it('moves visible widgets past hidden neighbors', () => {
    const catalog = MEMBER_WORK_WIDGETS;
    const order = catalog.map((item) => item.key);
    const hidden = toggleWidgetHidden({ order, hidden: [] }, catalog, 'appointments');
    const moved = moveVisibleWidgetKey(hidden.order, hidden.hidden, 'messages', 1);
    const visible = applyWidgetLayout(catalog, { order: moved, hidden: hidden.hidden }).map((item) => item.key);
    expect(visible[0]).toBe('cases');
    expect(visible[1]).toBe('messages');
  });

  it('opens the committee one-on-ones row on its own one-on-one desk, not the issue work desk', () => {
    const item = STAFF_HAT_FUNCTIONS.steward.find((entry) => entry.key === 'steward-appointments');
    expect(item?.href).toBe('/feature/steward-appointments');
    const featureKey = item?.href.replace('/feature/', '') ?? '';
    expect(featureKey).toBe('steward-appointments');
    expect(featureKey).not.toBe('steward');
  });
});

describe('deriveLiveStaffRoles', () => {
  const previewRoles: LiveStaffRole[] = ['vp'];
  const populated: NonNullable<LiveStaffScopeInput> = {
    roles: ['admin', 'steward'],
    chapterRoles: ['steward', 'advisor'],
  };
  const empty: ReturnType<typeof deriveLiveStaffRoles> = {
    organizationRoles: [],
    chapterRoles: [],
    authorizedRoles: [],
  };
  const authorizedUnion: LiveStaffRole[] = ['admin', 'steward', 'advisor'];
  const staffAuthorizedValues: LiveStaffScopeInput[] = [
    { ...populated, staffAuthorized: true },
    { ...populated, staffAuthorized: false },
    populated,
    null,
  ];

  it('keeps every role list empty outside an authenticated session, even when a leftover scope claims staffAuthorized', () => {
    for (const mode of ['signedOut', 'booting', 'mfaRequired']) {
      for (const organizationStaffScope of staffAuthorizedValues) {
        expect(deriveLiveStaffRoles({ mode, previewRoles: [], organizationStaffScope })).toEqual(empty);
      }
    }
  });

  it('keeps every role list empty while signed out, even when a leftover scope claims staffAuthorized', () => {
    for (const organizationStaffScope of staffAuthorizedValues) {
      expect(deriveLiveStaffRoles({ mode: 'signedOut', previewRoles, organizationStaffScope })).toEqual(empty);
    }
  });

  it('projects the preview hat as organization and authorized roles and never campaign roles', () => {
    const previewExpected: ReturnType<typeof deriveLiveStaffRoles> = {
      organizationRoles: previewRoles,
      chapterRoles: [],
      authorizedRoles: previewRoles,
    };
    for (const organizationStaffScope of staffAuthorizedValues) {
      expect(deriveLiveStaffRoles({ mode: 'preview', previewRoles, organizationStaffScope })).toEqual(previewExpected);
    }
  });

  it('projects the scope roles only for authenticated sessions with staffAuthorized strictly true', () => {
    expect(deriveLiveStaffRoles({
      mode: 'authenticated',
      previewRoles,
      organizationStaffScope: { ...populated, staffAuthorized: true },
    })).toEqual({
      organizationRoles: populated.roles,
      chapterRoles: populated.chapterRoles,
      authorizedRoles: authorizedUnion,
    });
    expect(deriveLiveStaffRoles({
      mode: 'authenticated',
      previewRoles,
      organizationStaffScope: { ...populated, staffAuthorized: false },
    })).toEqual(empty);
    expect(deriveLiveStaffRoles({
      mode: 'authenticated',
      previewRoles,
      organizationStaffScope: populated,
    })).toEqual(empty);
    expect(deriveLiveStaffRoles({
      mode: 'authenticated',
      previewRoles,
      organizationStaffScope: null,
    })).toEqual(empty);
  });
});

describe('live staff role choice (multi-role accounts)', () => {
  const twoRoles = deriveLiveStaffRoles({
    mode: 'authenticated',
    previewRoles: [],
    organizationStaffScope: { roles: ['admin'], chapterRoles: ['admin', 'steward'], staffAuthorized: true },
  });

  it('offers a choice only when the server confirmed more than one staff role, in desk order', () => {
    expect(selectableLiveStaffRoles(twoRoles)).toEqual(['steward', 'admin']);
    expect(selectableLiveStaffRoles({ organizationRoles: [], chapterRoles: ['admin'], authorizedRoles: ['admin'] })).toEqual([]);
    expect(selectableLiveStaffRoles({ organizationRoles: [], chapterRoles: [], authorizedRoles: [] })).toEqual([]);
  });

  it('keeps both roles unprojected until one is chosen, then projects exactly the chosen one', () => {
    expect(explicitLiveStaffHat(narrowLiveStaffRoles(twoRoles, null).authorizedRoles)).toBeNull();
    const steward = narrowLiveStaffRoles(twoRoles, 'steward');
    expect(steward).toEqual({ organizationRoles: [], chapterRoles: ['steward'], authorizedRoles: ['steward'] });
    expect(explicitLiveStaffHat(steward.authorizedRoles)).toBe('steward');
    const admin = narrowLiveStaffRoles(twoRoles, 'admin');
    expect(admin).toEqual({ organizationRoles: ['admin'], chapterRoles: ['admin'], authorizedRoles: ['admin'] });
  });

  it('ignores a pick that is not an authorized role and never adds a role', () => {
    expect(narrowLiveStaffRoles(twoRoles, 'vp')).toBe(twoRoles);
    const single: ReturnType<typeof deriveLiveStaffRoles> = { organizationRoles: [], chapterRoles: ['admin'], authorizedRoles: ['admin'] };
    expect(narrowLiveStaffRoles(single, 'steward')).toBe(single);
    expect(narrowLiveStaffRoles(single, 'admin')).toBe(single);
  });
});

// BUG-UG-HELD-FEATURE-TRACES-PACKET-LIMIT-AND-MAP-SUBTITLE-20261113
// (#8598): the Power map row names relationships
// (the Neuro Map) only once a read says it is on; held, it reads off.
describe('Power map row while the Neuro Map is held', () => {
  const map = workItemsForRoles([], ['admin']).find((item) => item.key === 'organization-map');

  it('names neither relationships nor topic readiness while it is held, off or unread', () => {
    expect(map).toBeDefined();
    expect(hatFunctionBlurb(map as HatFunction, false)).toBe('Employer structure, decision-makers, and sourced history.');
    expect(hatFunctionBlurb(map as HatFunction, false)).not.toMatch(/relationship|topic readiness/i);
  });

  it('reads exactly as before once released', () => {
    expect(hatFunctionBlurb(map as HatFunction, true)).toBe('Employer structure, decision-makers, relationships, and sourced history.');
  });

  it('leaves every other row as it is', () => {
    for (const item of workItemsForRoles([], ['admin']).filter((candidate) => candidate.key !== 'organization-map')) {
      expect(hatFunctionBlurb(item, false), item.key).toBe(item.blurb);
    }
  });
});

// #12837 (android-steward-182): the steward's caseload row described an empty
// state ("Empty until a coordinator names them") above a list of dozens of cases.
// W2B steward coherence: the steward logs time from the Casework desk. The row
// opens the member Workload log screen, which All features and Work already
// list once, so it stays a desk row only.
describe('committee member workload row', () => {
  it('opens the backed Workplace log from the Committee desk', () => {
    const row = STAFF_HAT_FUNCTIONS.steward.find((item) => item.key === 'workload');
    expect(row).toMatchObject({ label: 'Workplace log', href: '/feature/workload', icon: 'time' });
    expect(nativeCatalogLabel('es', row!.blurb!)).not.toBe(row!.blurb);
    expect(canOpenFeature('authenticated', 'workload', ['steward'], [])).toBe(true);
  });

  it('keeps one Workplace log entry in All tools and Work for a committee member', () => {
    const drawer = featureGroupsForRoles(['steward']).flatMap((group) => group.items);
    const work = workItemsForRoles(['steward']);
    for (const items of [drawer, work]) {
      expect(items.filter((item) => item.href === '/feature/workload').map((item) => item.key)).toEqual(['workload']);
    }
  });
});

describe('committee member caseload row', () => {
  const caseload = STAFF_HAT_FUNCTIONS.steward.find((item) => item.key === 'steward-caseload')!;
  it.each([
    ['en', 'The issues assigned to you, active and resolved.'],
    ['es', 'Los asuntos que tienes asignados, activos y resueltos.'],
  ] satisfies ['en' | 'es', string][])('describes what the caseload holds in %s', (language, blurb) => {
    expect(nativeCatalogLabel(language, caseload.blurb ?? '')).toBe(blurb);
    expect(caseload.blurb).not.toMatch(/Empty until/);
  });
});

// The chapter-key sorts build an authority key, so their order must not follow
// the device locale: they compare code units (compareText.ts), never localeCompare.
describe('campaign grant keys sort by code unit', () => {
  const membership = (chapterID: string) => ({ chapterID, selected: false, chapterRoles: ['vp'] });
  const uuids = ['c3f0a1e2-0000-4000-8000-000000000002', '0a9b8c7d-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-00000000000f', 'b0ffffff-0000-4000-8000-000000000010'];
  const nonAscii = ['éclair-chapter', 'eclair-chapter', 'Zeta-chapter', 'ñandú-chapter', 'zeta-chapter'];
  const keys = (ids: readonly string[]) => [
    chapterHealthMembershipGrants({ chapterMemberships: ids.map(membership) }).map(([id]) => id),
    chapterMembershipRoleGrants({ chapterMemberships: ids.map(membership), organizationID: null }).map(([id]) => id),
  ];

  it('keeps the order the locale sort gave for ASCII campaign ids', () => {
    const before = [...uuids].sort((left, right) => compareLabels(left, right, 'en'));
    expect(before).toEqual(['0a9b8c7d-0000-4000-8000-000000000001', 'b0ffffff-0000-4000-8000-000000000010', 'b1000000-0000-4000-8000-00000000000f', 'c3f0a1e2-0000-4000-8000-000000000002']);
    for (const ids of [uuids, [...uuids].reverse()]) expect(keys(ids)).toEqual([before, before]);
  });

  it('gives one stable order for non-ASCII ids whatever the input order or locale', () => {
    const expected = ['Zeta-chapter', 'eclair-chapter', 'zeta-chapter', 'éclair-chapter', 'ñandú-chapter'];
    for (const ids of [nonAscii, [...nonAscii].reverse(), [nonAscii[2]!, nonAscii[0]!, nonAscii[4]!, nonAscii[1]!, nonAscii[3]!]]) {
      expect(keys(ids)).toEqual([expected, expected]);
    }
  });
});

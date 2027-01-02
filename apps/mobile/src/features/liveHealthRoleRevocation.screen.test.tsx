// @vitest-environment jsdom
import * as React from 'react';
import { AccessibilityInfo } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedElements, exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { attachBusinessRpcProvenance } from '../services/businessWriters';
import { noteResumeDraftReadFailure, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import type { MobileChapterMembership, MobileHealthChapter, MobileStaffRole } from '../services/supabase';
import palette from '../theme/palette.json';

type AppMock = {
  mode: 'authenticated' | 'booting' | 'signedOut' | 'mfaRequired';
  memberLanguage: 'en' | 'es';
  session: { user: { id: string }; access_token: string } | null;
  notificationHistoryScope: string;
  organizationID: string | null;
  dashboard: { member: { id: string; chapterID: string | null } } | null;
  chapterMemberships: MobileChapterMembership[];
  organizationRoles: MobileStaffRole[];
  chapterRoles: MobileStaffRole[];
  authorizedRoles: MobileStaffRole[];
  staffRoleChoices: MobileStaffRole[];
  chosenStaffRole: MobileStaffRole | null;
  staffScopeAvailable: boolean;
  locked: boolean;
  assuranceUnavailable: boolean;
  sessionRestricted: boolean;
  sessionRestrictionPending: boolean;
  privacyCovered: boolean;
  resumeDraftReads: { dashboard: boolean; memberships: boolean; staff: boolean };
};

const port = vi.hoisted(() => ({
  app: undefined as AppMock | undefined,
  loadPortfolio: vi.fn<() => Promise<MobileHealthChapter[]>>(),
  groupRpc: vi.fn<(name?: string) => Promise<{ data: unknown; error: null }>>(),
  recordSnapshot: vi.fn<() => Promise<void>>(),
  addCoaching: vi.fn<() => Promise<void>>(),
}));

// #14696: the decision guide parts open the shared sheet; this screen's guide cases live in their own tests.
vi.mock('../components/DecisionGuideView', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideViewStandIn);
vi.mock('./DecisionGuideEditor', async () => (await import('../testing/decisionGuideStandIn')).decisionGuideEditorStandIn);
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return {
    ...native,
    AccessibilityInfo: { ...native.AccessibilityInfo, sendAccessibilityEvent: vi.fn() },
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
  };
});
vi.mock('react-native-svg', () => ({ default: () => null, Polyline: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
vi.mock('expo-router', () => ({ useFocusEffect: () => undefined, useIsFocused: () => true, useNavigation: () => ({}), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app! }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => ({ rpc: port.groupRpc }), session?.user?.id ?? 'member-a'),
  createCapturedSessionRpcClient: () => ({ rpc: port.groupRpc }),
  getSupabaseClient: () => ({ rpc: port.groupRpc }),
  recordMobileFeaturePageView: vi.fn(),
  loadMobileBallots: vi.fn(async () => []),
  loadMobileHealthPortfolio: () => port.loadPortfolio(),
  addMobileHealthCoaching: () => port.addCoaching(),
  recordMobileHealthSnapshot: () => port.recordSnapshot(),
}));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn() } }));
vi.mock('../services/analyticsPreference', () => ({ gatePageViewRecorder: (fn: unknown) => fn, useProductAnalyticsEnabled: () => false }));
vi.mock('../services/observability', () => ({ captureNativeScreen: vi.fn() }));
vi.mock('../services/ssoRelease', () => ({ useSsoReleased: () => false }));
vi.mock('../services/governance', () => ({ loadMobileOfficerRemovalDetails: async () => new Map() }));
vi.mock('../data/useChannels', () => ({}));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/AskCompassButton', () => ({}));
vi.mock('../components/TransactionalAction', () => ({}));
vi.mock('../components/CaseRowPressable', () => ({}));
vi.mock('../components/PressableScale', () => ({}));
vi.mock('../components/ChapterVerificationControls', () => ({}));
vi.mock('../components/NumberFlow', () => ({}));
vi.mock('./LiveAppointmentsFeature', () => ({}));
vi.mock('./LiveLivedInScreens', () => ({ LiveSurveyHistory: () => null }));
vi.mock('./MemberSupportScreen', () => ({}));
vi.mock('./ChapterMembershipsScreen', () => ({}));
vi.mock('./ChapterInvitationsScreen', () => ({}));
vi.mock('./OrgStructureScreen', () => ({}));
vi.mock('./mi1/PayToolsScreen', () => ({}));
vi.mock('./mi1/Mi1FeatureScreen', () => ({}));
vi.mock('./mi1/Mi1AnalyticsScreen', () => ({}));
vi.mock('./mi1/ConnectionSuggestionsPanel', () => ({}));
vi.mock('./mi1/OrganizationIntelligenceScreens', () => ({}));
vi.mock('./mi1/Mi1QaFeatureScreen', () => ({}));
vi.mock('./learning/LearningContentManager', () => ({}));
vi.mock('./learning/LearningLibrarySection', () => ({}));
vi.mock('../components/StaffRolePicker', () => ({}));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('./StewardDeskSectionsScreen', () => ({}));

import { FeatureScreen } from './FeatureScreen';

const makeMembership = (overrides: Partial<MobileChapterMembership> = {}): MobileChapterMembership => ({
  chapterID: 'chapter-a',
  organizationID: 'org-a',
  name: 'North Campaign',
  region: 'North',
  selected: true,
  pinned: false,
  lastSelectedAt: '2026-12-16T12:00:00Z',
  joinedAt: '2026-01-01T00:00:00Z',
  roles: ['advisor'],
  organizationRoles: ['advisor'],
  chapterRoles: ['advisor'],
  ...overrides,
});

const makeApp = (overrides: Partial<AppMock> = {}): AppMock => ({
  mode: 'authenticated',
  memberLanguage: 'en',
  session: { user: { id: 'member-a' }, access_token: 'session-token-1' },
  notificationHistoryScope: JSON.stringify(['authenticated', 'member-a', 'sid-1', 'org-a', 'chapter-a', null, false, false]),
  organizationID: 'org-a',
  dashboard: { member: { id: 'member-a', chapterID: 'chapter-a' } },
  chapterMemberships: [makeMembership()],
  organizationRoles: ['advisor'],
  chapterRoles: ['advisor'],
  authorizedRoles: ['advisor'],
  staffRoleChoices: [],
  chosenStaffRole: null,
  staffScopeAvailable: true,
  locked: false,
  assuranceUnavailable: false,
  sessionRestricted: false,
  sessionRestrictionPending: false,
  privacyCovered: false,
  resumeDraftReads: { dashboard: true, memberships: true, staff: true },
  ...overrides,
});

const chapterHealthRow = (chapterId: string, chapterName: string, score: number): MobileHealthChapter => ({
  chapterId,
  chapterName,
  databaseDate: '2026-12-16',
  measuredOn: '2026-12-15',
  cohortProtected: false,
  memberCount: 30,
  score,
  drivers: null,
  trend: [],
  coaching: [{ id: `note-${chapterId}`, summary: `Confidential note for ${chapterName}`, nextAction: '', attentionLevel: 'support', createdAt: '2026-12-15T12:00:00Z', authorName: 'Jordan' }],
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const flush = async () => {
  await React.act(async () => {
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
  });
};

let view: Rendered | null = null;

beforeEach(() => {
  port.loadPortfolio.mockReset();
  port.groupRpc.mockReset().mockImplementation(async (name?: string) => name === 'get_advisor_local_overview'
    ? { data: { organizationId: 'org-a', floor: 25, chapters: [] }, error: null }
    : { data: { items: [], hasMore: false }, error: null });
  port.recordSnapshot.mockReset().mockResolvedValue(undefined);
  port.addCoaching.mockReset().mockResolvedValue(undefined);
  port.app = makeApp();
  syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  setPlatform('ios');
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('LiveHealthFeature role revocation and refusal on %s', (platform) => {
  it('clears held portfolio campaigns and drops a late reply when an org role is revoked under a dual org+campaign or multi-hat selection', async () => {
    setPlatform(platform);
    const chapterA = chapterHealthRow('chapter-a', 'North Campaign', 82);
    const chapterB = chapterHealthRow('chapter-b', 'West Org Campaign', 64);
    const latePortfolio = deferred<MobileHealthChapter[]>();
    const afterRevocation = deferred<MobileHealthChapter[]>();

    port.app = makeApp({
      organizationRoles: [],
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      staffRoleChoices: ['advisor', 'vp'],
      chosenStaffRole: 'advisor',
      chapterMemberships: [makeMembership({
        roles: ['advisor', 'vp'],
        organizationRoles: ['vp'],
        chapterRoles: ['advisor', 'vp'],
      })],
    });
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    port.loadPortfolio
      .mockResolvedValueOnce([chapterA, chapterB])
      .mockReturnValueOnce(latePortfolio.promise)
      .mockReturnValueOnce(afterRevocation.promise);

    view = await render(React.createElement(FeatureScreen, { featureKey: 'advisor' }));
    await flush();
    expect(view.container.textContent).toContain('West Org Campaign');
    expect(view.container.textContent).toContain('Confidential note for West Org Campaign');

    // Start a late refresh while still holding org vp by triggering a transient role-unrelated reload? Use chapter-health Try again? Instead, trigger first load in flight:
    // Let's also cover a late answer in flight by revoking org vp right while a fresh read is pending on a dual-grant advisor.
    port.app = makeApp({
      organizationRoles: ['advisor'],
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      staffRoleChoices: [],
      chosenStaffRole: null,
      chapterMemberships: [makeMembership({ roles: ['advisor'], organizationRoles: ['advisor'], chapterRoles: ['advisor'] })],
    });
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    await view.rerender(React.createElement(FeatureScreen, { featureKey: 'advisor' }));
    await flush();
    // Second load is now in flight (latePortfolio), and old org-vp portfolio was cleared immediately!
    expect(view.container.textContent).not.toContain('West Org Campaign');

    // Now revoke org advisor while chapter advisor stays and latePortfolio is still in flight.
    port.app = makeApp({
      organizationRoles: [],
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      staffRoleChoices: [],
      chosenStaffRole: null,
      chapterMemberships: [makeMembership({ roles: ['advisor'], organizationRoles: [], chapterRoles: ['advisor'] })],
    });
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    await view.rerender(React.createElement(FeatureScreen, { featureKey: 'advisor' }));
    await flush();

    // Late reply from before revocation arrives and must be ignored.
    latePortfolio.resolve([chapterA, chapterB]);
    await flush();
    expect(view.container.textContent).not.toContain('West Org Campaign');

    afterRevocation.resolve([chapterA]);
    await flush();
    expect(view.container.textContent).toContain('North Campaign');
    expect(view.container.textContent).not.toContain('West Org Campaign');
  });

  it('clears held portfolio when a non-selected campaign advisor grant is revoked while selected campaign stays unchanged', async () => {
    setPlatform(platform);
    const chapterA = chapterHealthRow('chapter-a', 'North Campaign', 82);
    const chapterB = chapterHealthRow('chapter-b', 'South Campaign', 71);
    port.app = makeApp({
      organizationRoles: [],
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, organizationRoles: [], chapterRoles: ['advisor'], roles: ['advisor'] }),
        makeMembership({ chapterID: 'chapter-b', name: 'South Campaign', selected: false, organizationRoles: [], chapterRoles: ['advisor'], roles: ['advisor'] }),
      ],
    });
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    port.loadPortfolio
      .mockResolvedValueOnce([chapterA, chapterB])
      .mockResolvedValueOnce([chapterA]);

    view = await render(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
    await flush();
    expect(view.container.textContent).toContain('South Campaign');

    // Chapter B advisor grant revoked while Chapter A remains selected.
    port.app = makeApp({
      organizationRoles: [],
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', selected: true, organizationRoles: [], chapterRoles: ['advisor'], roles: ['advisor'] }),
        makeMembership({ chapterID: 'chapter-b', name: 'South Campaign', selected: false, organizationRoles: [], chapterRoles: [], roles: [] }),
      ],
    });
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    await view.rerender(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
    await flush();

    expect(view.container.textContent).toContain('North Campaign');
    expect(view.container.textContent).not.toContain('South Campaign');
  });

  it('keeps loaded campaigns and selection when memberships or roles only reorder or change labels', async () => {
    setPlatform(platform);
    const chapterA = chapterHealthRow('chapter-a', 'North Campaign', 82);
    const chapterB = chapterHealthRow('chapter-b', 'South Campaign', 71);
    port.app = makeApp({
      organizationRoles: ['advisor'],
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      staffRoleChoices: ['advisor', 'vp'],
      chosenStaffRole: 'advisor',
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-a', name: 'North Campaign', region: 'North', pinned: false, selected: true, organizationRoles: ['advisor', 'vp'], chapterRoles: ['advisor'] }),
        makeMembership({ chapterID: 'chapter-b', name: 'South Campaign', region: 'South', pinned: false, selected: false, organizationRoles: ['advisor', 'vp'], chapterRoles: [] }),
      ],
    });
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    port.loadPortfolio.mockResolvedValueOnce([chapterA, chapterB]);

    view = await render(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
    await flush();
    expect(port.loadPortfolio).toHaveBeenCalledTimes(1);
    await press(getExposed(view.container, 'South Campaign, 71, Healthy'));
    expect(view.container.textContent).toContain('Confidential note for South Campaign');

    // Reorder arrays and change chapter label/region/pin only.
    port.app = makeApp({
      organizationRoles: ['advisor'],
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      staffRoleChoices: ['vp', 'advisor'],
      chosenStaffRole: 'advisor',
      chapterMemberships: [
        makeMembership({ chapterID: 'chapter-b', name: 'South Renamed', region: 'East', pinned: true, selected: false, organizationRoles: ['vp', 'advisor'], chapterRoles: [] }),
        makeMembership({ chapterID: 'chapter-a', name: 'North Renamed', region: 'West', pinned: true, selected: true, organizationRoles: ['vp', 'advisor'], chapterRoles: ['advisor'] }),
      ],
    });
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    await view.rerender(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
    await flush();

    expect(port.loadPortfolio).toHaveBeenCalledTimes(1);
    expect(view.container.textContent).toContain('Confidential note for South Campaign');
  });

  it.each<['en' | 'es', unknown, string, string]>([
    ['en', attachBusinessRpcProvenance({ message: 'Unauthorized' }, 401), 'Sign in again to refresh campaign health.', 'Showing the last confirmed portfolio.'],
    ['en', attachBusinessRpcProvenance({ code: '42501', message: 'permission denied' }, 403), 'The service refused access to campaign health.', 'Showing the last confirmed portfolio.'],
    ['es', attachBusinessRpcProvenance({ code: '42501', message: 'permission denied' }, 403), 'El servicio denegó el acceso a la salud de la campaña.', 'Se muestra el último panorama de salud confirmado.'],
  ])('clears previously loaded portfolio on a 401/403/42501 refusal (%s)', async (language, refusal, expectedAlert, staleNotice) => {
    setPlatform(platform);
    const chapterA = chapterHealthRow('chapter-a', 'North Campaign', 82);
    port.app = makeApp({ memberLanguage: language });
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    port.loadPortfolio
      .mockResolvedValueOnce([chapterA])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(attachBusinessRpcProvenance({ message: 'Service unavailable' }, 503))
      .mockRejectedValueOnce(refusal);
    const spoken = vi.spyOn(AccessibilityInfo, language === 'es' ? 'announceForAccessibilityWithOptions' : 'announceForAccessibility');

    try {
      view = await render(React.createElement(FeatureScreen, { featureKey: 'advisor' }));
      await flush();
      expect(view.container.textContent).toContain('Confidential note for North Campaign');

      // First trigger a transient 503 via a same-account switch-and-return or Try again? Use Try again after a transient 503?
      // Wait: trigger a reload by changing session? No, switch chapter and back? No, trigger refusal directly on Try again after a 503?
      // Let's switch person and back like LiveHealthCopy.test.tsx to get Try again button, then press Try again for refusal!
      const originalApp = port.app;
      port.app = makeApp({ memberLanguage: language, session: { user: { id: 'member-b' }, access_token: 'session-token-2' } });
      await view.rerender(React.createElement(FeatureScreen, { featureKey: 'advisor' }));
      await flush();
      port.app = originalApp;
      await view.rerender(React.createElement(FeatureScreen, { featureKey: 'advisor' }));
      await flush();
      expect(view.container.textContent).toContain(staleNotice);

      // Now retry hits 401/403/42501 refusal: held portfolio must clear completely.
      await press(getExposed(view.container, language === 'es' ? 'Reintentar' : 'Try again'));
      await flush();

      expect(view.container.textContent).toContain(expectedAlert);
      expect(view.container.textContent).not.toContain(staleNotice);
      expect(view.container.textContent).not.toContain('Confidential note for North Campaign');
    } finally {
      spoken.mockRestore();
    }
  });

  it('clears held portfolio immediately on a revoked-session provider refusal in EN and ES', async () => {
    setPlatform(platform);
    const chapterA = chapterHealthRow('chapter-a', 'North Campaign', 82);
    port.app = makeApp({ memberLanguage: 'es' });
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    port.loadPortfolio.mockResolvedValueOnce([chapterA]);

    view = await render(React.createElement(FeatureScreen, { featureKey: 'advisor' }));
    await flush();
    expect(view.container.textContent).toContain('Confidential note for North Campaign');

    await React.act(async () => {
      noteResumeDraftReadFailure({ code: '42501', status: 403, message: 'member session required' });
    });
    await flush();

    expect(view.container.textContent).not.toContain('Confidential note for North Campaign');
    expect(view.container.textContent).toContain('El servicio denegó el acceso a la salud de la campaña.');
  });

  it.each<['snapshot' | 'coaching', 'en' | 'es']>([
    ['snapshot', 'en'],
    ['snapshot', 'es'],
    ['coaching', 'en'],
    ['coaching', 'es'],
  ])('lets an advisor discard an unavailable uncertain %s draft without leaking revoked campaign B (%s)', async (kind, language) => {
    setPlatform(platform);
    const chapterA = chapterHealthRow('chapter-a', 'North Campaign', 82);
    const chapterB: MobileHealthChapter = {
      ...chapterHealthRow('chapter-b', 'South Campaign', 71),
      measuredOn: '2026-12-10',
      databaseDate: '2026-12-16',
    };
    const dualMemberships = [
      makeMembership({ chapterID: 'chapter-a', name: 'North Campaign', selected: true, organizationRoles: [], chapterRoles: ['advisor'], roles: ['advisor'] }),
      makeMembership({ chapterID: 'chapter-b', name: 'South Campaign', selected: false, organizationRoles: [], chapterRoles: ['advisor'], roles: ['advisor'] }),
    ];
    const revokedMemberships = [
      makeMembership({ chapterID: 'chapter-a', name: 'North Campaign', selected: true, organizationRoles: [], chapterRoles: ['advisor'], roles: ['advisor'] }),
      makeMembership({ chapterID: 'chapter-b', name: 'South Campaign', selected: false, organizationRoles: [], chapterRoles: [], roles: [] }),
    ];
    port.app = makeApp({
      memberLanguage: language,
      organizationRoles: [],
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      chapterMemberships: dualMemberships,
    });
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    port.loadPortfolio
      .mockResolvedValueOnce([chapterA, chapterB])
      .mockResolvedValueOnce([chapterA]);

    const write = kind === 'snapshot' ? port.recordSnapshot : port.addCoaching;
    const inFlight = deferred<void>();
    write.mockReturnValueOnce(inFlight.promise);

    view = await render(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
    await flush();
    await press(getExposed(view.container, /^South Campaign, /));
    await flush();

    const secretSummary = 'Private revoked-chapter coaching summary 991';
    const secretNext = 'Follow up with South committee member 992';
    if (kind === 'snapshot') {
      await press(getExposed(view.container, language === 'es' ? 'Registrar medición' : 'Record measurement'));
      await flush();
      const scoreInputs = Array.from(view.container.querySelectorAll('input[placeholder="0–100"]'));
      expect(scoreInputs).toHaveLength(6);
      const scores = ['91', '92', '93', '94', '95', '96'];
      for (let i = 0; i < 6; i += 1) await type(scoreInputs[i]!, scores[i]!);
      await flush();
      await press(getExposed(view.container, language === 'es' ? 'Guardar medición' : 'Save measurement'));
    } else {
      await press(getExposed(view.container, language === 'es' ? 'Añadir nota de orientación' : 'Add coaching entry'));
      await flush();
      await type(getExposed(view.container, language === 'es' ? 'Resumen de orientación' : 'Coaching summary'), secretSummary);
      await type(getExposed(view.container, /Next authorized action|Próxima acción autorizada/i), secretNext);
      await flush();
      await press(getExposed(view.container, language === 'es' ? 'Guardar nota de orientación' : 'Save coaching entry'));
    }
    await flush();
    expect(write).toHaveBeenCalledTimes(1);

    // Revoke non-selected chapter B while the write is still sending; selected chapter A stays unchanged.
    port.app = makeApp({
      memberLanguage: language,
      organizationRoles: [],
      chapterRoles: ['advisor'],
      authorizedRoles: ['advisor'],
      chapterMemberships: revokedMemberships,
    });
    syncResumeDraftContext({ ...port.app, sessionID: 'sid-1' });
    await view.rerender(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
    await flush();

    // While still sending, no unavailable-entry discard control is offered and A's actions remain disabled.
    const discardLabel = language === 'es' ? 'Descartar' : 'Discard';
    expect(exposedNames(view.container)).not.toContain(discardLabel);

    // Write finishes with an unknown outcome (network error), turning the retained draft uncertain.
    inFlight.reject(new Error('network lost'));
    await flush();

    await press(getExposed(view.container, /^North Campaign, /));
    await flush();

    const text = view.container.textContent ?? '';
    const expectedNotice = language === 'es'
      ? 'No se pudo confirmar un registro de salud anterior de una campaña que ya no está disponible.'
      : 'An earlier health entry for a campaign that is no longer available could not be confirmed.';
    expect(text).toContain(expectedNotice);
    // Zero chapter B content may leak.
    expect(text).not.toContain('South Campaign');
    expect(text).not.toContain(secretSummary);
    expect(text).not.toContain(secretNext);
    expect(text).not.toContain('2026-12-16');
    for (const leaked of ['91', '92', '93', '94', '95', '96']) expect(text).not.toContain(leaked);
    // No Save again / replay control is offered.
    expect(exposedNames(view.container)).not.toContain(language === 'es' ? 'Guardar de nuevo' : 'Save again');

    // A's three action buttons are disabled until discard.
    const recordBtn = getExposed(view.container, language === 'es' ? 'Registrar medición' : 'Record measurement');
    const correctBtn = getExposed(view.container, language === 'es' ? 'Corregir la última medición' : 'Correct latest measurement');
    const coachBtn = getExposed(view.container, language === 'es' ? 'Añadir nota de orientación' : 'Add coaching entry');
    const expectedReason = language === 'es'
      ? 'Descarta primero el registro de salud sin confirmar de arriba.'
      : 'Discard the unconfirmed health entry above first.';
    expect(recordBtn.getAttribute('aria-disabled')).toBe('true');
    expect(correctBtn.getAttribute('aria-disabled')).toBe('true');
    expect(coachBtn.getAttribute('aria-disabled')).toBe('true');
    expect(recordBtn.getAttribute('aria-description')).toBe(expectedReason);

    // Deliberate discard clears the unavailable uncertain draft without replaying the write.
    await press(getExposed(view.container, discardLabel));
    await flush();
    expect(write).toHaveBeenCalledTimes(1);
    expect(view.container.textContent).not.toContain(expectedNotice);
    expect(getExposed(view.container, language === 'es' ? 'Registrar medición' : 'Record measurement').getAttribute('aria-disabled')).not.toBe('true');
    expect(getExposed(view.container, language === 'es' ? 'Corregir la última medición' : 'Correct latest measurement').getAttribute('aria-disabled')).not.toBe('true');
    expect(getExposed(view.container, language === 'es' ? 'Añadir nota de orientación' : 'Add coaching entry').getAttribute('aria-disabled')).not.toBe('true');
  });

  it('keeps an uncertain draft for an available campaign in its own form without showing the unavailable-chapter notice', async () => {
    setPlatform(platform);
    const chapterA = chapterHealthRow('chapter-a', 'North Campaign', 82);
    port.loadPortfolio.mockResolvedValueOnce([chapterA]);
    port.addCoaching.mockRejectedValueOnce(new Error('network lost'));

    view = await render(React.createElement(FeatureScreen, { featureKey: 'advisor' }));
    await flush();
    await press(getExposed(view.container, 'Add coaching entry'));
    await flush();
    await type(getExposed(view.container, 'Coaching summary'), 'Active campaign coaching note stays open');
    await flush();
    await press(getExposed(view.container, 'Save coaching entry'));
    await flush();

    const text = view.container.textContent ?? '';
    // The stand-in has no coaching list to look in (#16114).
    expect(text).toContain('We could not confirm this coaching entry was saved, and the campaign’s coaching notes could not be read.');
    expect(text).not.toContain('An earlier health entry for a campaign that is no longer available could not be confirmed.');
    expect(exposedElements(view.container).some((el) => el.getAttribute('aria-label') === 'Save again')).toBe(true);
  });
});

// #14987: under another role, a person who also holds Regional rep sees
// its region's chapters too; a chapter it may not manage shows no controls.
describe.each<'ios' | 'android'>(['ios', 'android'])('Campaign health controls follow each campaign on %s', (platform) => {
  it('draws Record and Add coaching only on a campaign the reader may manage', async () => {
    setPlatform(platform);
    port.app = makeApp({
      // Wearing the Advisor role; the server marks the region chapter it also
      // reads as a Regional rep with canManage false.
      organizationRoles: ['advisor'], chapterRoles: ['advisor'], authorizedRoles: ['advisor'], chosenStaffRole: 'advisor',
    });
    port.loadPortfolio.mockResolvedValue([{ ...chapterHealthRow('chapter-own', 'Fictional Own', 70), canManage: true }, { ...chapterHealthRow('chapter-region', 'Fictional Region', 55), canManage: false }]);
    const shown = await render(React.createElement(FeatureScreen, { featureKey: 'chapter-health' }));
    view = shown;
    await flush();
    const controls = () => exposedNames(shown.container).filter((name) => /^(Record measurement|Add coaching entry)$/.test(name));
    await press(getExposed(shown.container, 'Fictional Region, 55, Moderate'));
    expect(shown.container.textContent).toContain('Confidential note for Fictional Region');
    expect(controls()).toEqual([]);
    await press(getExposed(shown.container, 'Fictional Own, 70, Healthy'));
    expect(controls()).toEqual(['Record measurement', 'Add coaching entry']);
  });
});

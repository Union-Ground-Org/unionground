// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { act, createElement, type PropsWithChildren } from 'react';

import { describe, expect, it, vi } from 'vitest';

import { canOpenFeature, canOpenPreviewFeature, isStaffOnlyFeatureKey } from '../../lib/featureCatalog';
import {
  authorizeAnalyticsAccess,
  buildNativeActor,
  composeAnalyticsCore,
  createAnalyticsCoreAdapter,
  MI1_ANALYTICS_NATIVE_PERSISTENCE,
} from '../../lib/mi1AnalyticsShared';
import { routeFromNotification } from '../../lib/routes';
import { READ_DEADLINE_MS } from '../../lib/readDeadline';
import { getExposed, press, render } from '../../testing/reactNativeStandIn';
import { resolveTheme } from '../../theme/tokens';
import { Mi1AnalyticsScreen } from './Mi1AnalyticsScreen';
import { AnalyticsCoreScreen } from './AnalyticsCoreScreen';

const language = vi.hoisted(() => ({ current: 'en' }));
const refreshPress = vi.hoisted(() => ({ handler: undefined as (() => void) | undefined }));
// The charts on this screen (Pareto #13175, Sankey #13244) draw with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../components/ui', async () => {
  const ui = await import('../../testing/uiStandIn');
  return {
    ...ui,
    StateMessage: (props: Parameters<typeof ui.StateMessage>[0] & { action?: PropsWithChildren['children'] }) =>
      createElement('div', { 'aria-live': 'polite' }, createElement(ui.StateMessage, props), props.action),
    Button: (props: Parameters<typeof ui.Button>[0]) => {
      if (props.label === 'Refresh') refreshPress.handler = props.onPress;
      return createElement('div', { 'aria-busy': props.busy }, createElement(ui.Button, props));
    },
  };
});
vi.mock('../../components/QuarterlySurveyGate', () => ({ QuarterlySurveyGate: ({ children }: PropsWithChildren) => children }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground') }));
const route = vi.hoisted(() => ({ app: {} as Record<string, unknown>, snapshot: vi.fn(), workspace: vi.fn() }));
vi.mock('../../services/supabase', () => ({
  loadMobileOrganizationAnalyticsSnapshot: route.snapshot,
  loadMobileOrganizationAnalyticsWorkspace: route.workspace,
}));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ ...route.app, memberLanguage: language.current }) }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
// Mobile CI installs only apps/mobile. Use the shared implementation without
// requiring the web re-export's package link in root node_modules.
vi.mock('../../../../../src/lib/featureSwitches.js', () => import('../../../../../src/lib/shared-core/featureSwitches.js'));

function source(relativeFromThisFile: string): string {
  return readFileSync(fileURLToPath(new URL(relativeFromThisFile, import.meta.url)), 'utf8');
}

// Pins the argument order of the composeAnalyticsCore call without pinning the casts,
// so dropping `as any` stays green but swapping snapshot and workspace does not.
const COMPOSE_ANALYTICS_CORE_CALL =
  /composeAnalyticsCore\(\{\s*snapshot:\s*snapshot(?:\s+as\s+\w+)?,\s*workspace:\s*workspace(?:\s+as\s+\w+)?,\s*viewer\s*\}\)/;

describe('MI1 native analytics wiring', () => {
  it.each([
    ['en', 'Current totals', 'Analytics: Statistics', 'Analytics: Portal usage', 'Portal usage'],
    ['es', 'Totales actuales', 'Analítica: Estadísticas', 'Analítica: Uso del portal', 'Uso del portal'],
  ])('shows the analytics heading and uses the same tab name on screen and in accessibility in %s', async (lang, totals, stats, usage, visibleUsage) => {
    language.current = lang;
    const actor = buildNativeActor({
      userId: 'operator-1', organizationId: 'org-a', roles: ['admin'], organizationRoles: ['admin'],
      selectedHat: 'admin', authenticated: true, mfaSatisfied: true,
    });
    const loadSnapshot = async () => ({ organizationId: 'org-a', privacyThreshold: 25 });
    const screen = await render(createElement(AnalyticsCoreScreen, { actor, loadSnapshot }));
    try {
      expect(screen.container.textContent).toContain(totals);
      const statsTab = getExposed(screen.container, stats);
      const usageTab = getExposed(screen.container, usage);
      expect(usageTab.textContent).toBe(visibleUsage);
      expect(statsTab.getAttribute('aria-selected')).toBe('true');
      await press(usageTab);
      expect(usageTab.getAttribute('aria-selected')).toBe('true');
      expect(statsTab.getAttribute('aria-selected')).toBe('false');
    } finally { await screen.unmount(); }
  });

  it('explains a failed snapshot in the saved language and retries from the translated action', async () => {
    language.current = 'es';
    const actor = buildNativeActor({
      userId: 'operator-1', organizationId: 'org-a', roles: ['admin'], organizationRoles: ['admin'],
      selectedHat: 'admin', authenticated: true, mfaSatisfied: true,
    });
    const loadSnapshot = vi.fn<() => Promise<Record<string, unknown>>>()
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ organizationId: 'org-a', privacyThreshold: 25 });
    const screen = await render(createElement(AnalyticsCoreScreen, { actor, loadSnapshot }));
    try {
      expect(screen.container.textContent).toContain('La analítica de la organización no está disponible');
      expect(screen.container.textContent).toContain('No se muestran datos anteriores de la organización.');
      await press(getExposed(screen.container, 'Reintentar'));
      expect(loadSnapshot).toHaveBeenCalledTimes(2);
      expect(getExposed(screen.container, 'Analítica: Estadísticas')).toBeTruthy();
    } finally { await screen.unmount(); }
  });

  it.each<[string, string]>([
    ['en', 'Refresh'],
    ['es', 'Actualizar'],
  ])('offers a refresh action for a non-ready snapshot in %s', async (lang, refresh) => {
    language.current = lang;
    const actor = buildNativeActor({
      userId: 'operator-1', organizationId: 'org-a', roles: ['admin'], organizationRoles: ['admin'],
      selectedHat: 'admin', authenticated: true, mfaSatisfied: true,
    });
    const loadSnapshot = vi.fn(async () => ({}));
    const loadWorkspace = vi.fn(async () => ({}));
    const screen = await render(createElement(AnalyticsCoreScreen, { actor, loadSnapshot, loadWorkspace }));
    try {
      expect(loadSnapshot).toHaveBeenCalledTimes(1);
      expect(loadWorkspace).toHaveBeenCalledTimes(1);
      await press(getExposed(screen.container, refresh));
      expect(loadSnapshot).toHaveBeenCalledTimes(2);
      expect(loadWorkspace).toHaveBeenCalledTimes(2);
    } finally { await screen.unmount(); }
  });

  it('accepts only one retry from two rapid Refresh presses while the loader is pending', async () => {
    language.current = 'en';
    const actor = buildNativeActor({
      userId: 'operator-1', organizationId: 'org-a', roles: ['admin'], organizationRoles: ['admin'],
      selectedHat: 'admin', authenticated: true, mfaSatisfied: true,
    });
    let resolveSnapshot!: (value: Record<string, unknown>) => void;
    const pending = new Promise<Record<string, unknown>>((resolve) => { resolveSnapshot = resolve; });
    const loadSnapshot = vi.fn<() => Promise<Record<string, unknown>>>().mockResolvedValueOnce({}).mockReturnValue(pending);
    const loadWorkspace = vi.fn(async () => ({}));
    const screen = await render(createElement(AnalyticsCoreScreen, { actor, loadSnapshot, loadWorkspace }));
    try {
      const refresh = getExposed(screen.container, 'Refresh');
      const queuedPress = refreshPress.handler;
      expect(queuedPress).toBeTypeOf('function');
      await press(refresh);
      // A second tap can already be queued with the handler from the same render.
      await act(async () => queuedPress?.());
      expect(loadSnapshot).toHaveBeenCalledTimes(2);
      expect(loadWorkspace).toHaveBeenCalledTimes(2);
      expect(getExposed(screen.container, 'Refresh')).toBe(refresh);
      expect(refresh.getAttribute('aria-disabled')).toBe('true');
      expect(refresh.parentElement?.getAttribute('aria-busy')).toBe('true');

      await act(async () => resolveSnapshot({}));
      expect(refresh.hasAttribute('aria-disabled')).toBe(false);
      expect(refresh.parentElement?.getAttribute('aria-busy')).toBe('false');
    } finally { await screen.unmount(); }
  });

  it.each([
    ['en', 'Try again', 'Organization analytics are unavailable'],
    ['es', 'Reintentar', 'La analítica de la organización no está disponible'],
  ])('ends a hung workspace read and retries both reads in %s', async (lang, retry, failure) => {
    language.current = lang;
    const actor = buildNativeActor({
      userId: 'operator-1', organizationId: 'org-a', roles: ['admin'], organizationRoles: ['admin'],
      selectedHat: 'admin', authenticated: true, mfaSatisfied: true,
    });
    const loadSnapshot = vi.fn(async () => ({}));
    const loadWorkspace = vi.fn<() => Promise<Record<string, unknown>>>()
      .mockReturnValueOnce(new Promise<never>(() => {})).mockResolvedValue({});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const screen = await render(createElement(AnalyticsCoreScreen, { actor, loadSnapshot, loadWorkspace }));
    try {
      expect(screen.container.textContent).not.toContain(failure);
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
      expect([...screen.container.querySelectorAll('[aria-live=polite]')].some((region) => region.textContent?.includes(failure))).toBe(true);
      await press(getExposed(screen.container, retry));
      expect(loadSnapshot).toHaveBeenCalledTimes(2);
      expect(loadWorkspace).toHaveBeenCalledTimes(2);
      expect(screen.container.textContent).not.toContain(failure);
    } finally { await screen.unmount(); vi.useRealTimers(); language.current = 'en'; }
  });

  it('registers Organization analytics as a staff-only destination', () => {
    expect(canOpenPreviewFeature('analytics', 'member')).toBe(false);
    expect(canOpenPreviewFeature('analytics', 'steward')).toBe(true);
    expect(isStaffOnlyFeatureKey('analytics')).toBe(true);
    expect(routeFromNotification({ screen: 'analytics' })).toBeNull();
  });

  it('uses an explicit selected organization and never invents a tenant', () => {
    expect(MI1_ANALYTICS_NATIVE_PERSISTENCE.analyticsSnapshot).toBe(true);
    expect(MI1_ANALYTICS_NATIVE_PERSISTENCE.analyticsWorkspace).toBe(true);
    expect(MI1_ANALYTICS_NATIVE_PERSISTENCE.memberReportCard).toBe(true);

    const empty = buildNativeActor({
      userId: 'member-1',
      chapterId: 'wor',
      roles: ['admin'],
      organizationRoles: ['admin'],
      selectedHat: 'admin',
      authenticated: true,
    });
    expect(empty.organizationId).toBeNull();
    expect(authorizeAnalyticsAccess({
      organizationId: empty.organizationId,
      selectedHat: 'admin',
      roles: ['admin'],
      organizationRoles: ['admin'],
    }).ok).toBe(false);

    const scoped = buildNativeActor({
      userId: 'member-1',
      organizationId: 'org-a',
      chapterId: 'wor',
      roles: ['admin'],
      organizationRoles: ['admin'],
      selectedHat: 'admin',
      authenticated: true,
    });
    expect(authorizeAnalyticsAccess({
      organizationId: scoped.organizationId,
      selectedHat: scoped.selectedHat,
      roles: scoped.roles,
      organizationRoles: scoped.organizationRoles,
    }).ok).toBe(true);

    const desk = composeAnalyticsCore({
      snapshot: null,
      viewer: { organizationId: null, selectedHat: 'steward', roles: ['steward'] },
    });
    expect(desk.state).toBe('empty');
    expect(desk.stats).toBeNull();

    const adapter = createAnalyticsCoreAdapter();
    expect(adapter.requestedRpcs.snapshot).toBe('get_organization_analytics_snapshot');
  });

  it('reuses shared engines and backed preview history without mounting the web desk', () => {
    const shared = source('../../lib/mi1AnalyticsShared.ts');
    const analytics = source('./AnalyticsCoreScreen.tsx');
    const wrapper = source('./Mi1AnalyticsScreen.tsx');
    const service = source('../../services/supabase.ts');
    const feature = source('../FeatureScreen.tsx');

    expect(shared).toContain("from '../../../../src/features/analytics/contract.js'");
    expect(shared).not.toContain('AnalyticsCoreDesk');
    expect(shared).toContain('createPreviewAnalyticsSnapshot');
    expect(wrapper).toContain("mode === 'preview'");
    expect(shared).not.toContain('createQaRpcAdapter');
    expect(analytics).toMatch(COMPOSE_ANALYTICS_CORE_CALL);
    expect(analytics).toContain('<AnalyticsTab desk={desk} tab={tab} />');
    expect(analytics).toContain('paginateAnalyticsLayouts(layouts, page)');
    expect(analytics).toContain('paginateAnalyticsMembers(members, page)');
    expect(analytics).toContain('<PaginatedMembers members={desk.workspace.members}');
    expect(analytics).not.toContain('workspace.workers.slice(0, 50)');
    expect(analytics).toContain('<PaginatedLayouts key="studio"');
    expect(analytics).toContain('<PaginatedLayouts key="chapter-charts"');
    expect(analytics).toContain('label={copy.next}');
    expect(shared).toContain('paginateAnalyticsLayouts');
    expect(shared).toContain('paginateAnalyticsMembers');
    expect(analytics).toContain("import { useAccessibilityAnnouncementQueue } from '../../lib/announce'");
    expect(analytics).toContain('accessibilityLiveRegion="polite"');
    expect(analytics).toContain('queueAnnouncement(pageAnnouncement(nextPage))');
    expect(wrapper).toContain('loadMobileOrganizationAnalyticsSnapshot');
    expect(wrapper).toContain('organizationID, organizationRoles, chapterRoles } = useApp()');
    expect(service).toContain("supabase.rpc('get_organization_analytics_snapshot')");
    expect(service).toContain("supabase.rpc('get_organization_analytics_workspace')");
    expect(feature).toContain("if (featureKey === 'analytics')");
    expect(feature).toContain('<Mi1AnalyticsScreen />');
  });
});

// Exercise the real route component with its stable mobile loaders, not
// freshly allocated callbacks that would force a reload on every render.
describe.each(['en', 'es'])('staff analytics scope: %s', lang => {
  const explorer = lang === 'en' ? 'Analytics: Explorer' : 'Analítica: Explorador';
  const score = lang === 'en' ? 'Score 73 · 2 active issues' : 'Puntuación: 73 · Asuntos activos: 2';
  const member = { organizationId: 'org-a', chapterId: 'north', chapterName: 'North', id: 'row:north', name: 'Rowan Test',
    overallScore: 73, profileReadiness: 100, participationScore: 60, followThrough: 60, attention: 'steady', activeCases: 2 };
  function setScope(person = 'a', role = 'steward', org = 'org-a', chapter = 'north') {
    language.current = lang;
    route.app = { mode: 'authenticated', dashboard: { member: { id: person, chapterID: chapter } },
      organizationID: org, organizationRoles: [role], authorizedRoles: [role], chapterRoles: [],
      chapterMemberships: [{ chapterID: chapter, selected: true }] };
  }
  async function open() {
    setScope();
    route.snapshot.mockReset().mockResolvedValue({ organizationId: 'org-a', privacyThreshold: 25 });
    route.workspace.mockReset().mockResolvedValue({ organizationId: 'org-a', privacyThreshold: 25, members: [member] });
    const screen = await render(createElement(Mi1AnalyticsScreen));
    await press(getExposed(screen.container, explorer));
    expect(screen.container.textContent).toContain(score);
    return screen;
  }

  it('keeps equivalent scopes stable and ignores a late response after consent changes', async () => {
    const screen = await open();
    try {
      setScope();
      await screen.rerender(createElement(Mi1AnalyticsScreen));
      expect(route.workspace).toHaveBeenCalledTimes(1);
      expect(screen.container.textContent).toContain(score);

      let finish!: (value: unknown) => void;
      route.workspace.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
      setScope('b');
      await screen.rerender(createElement(Mi1AnalyticsScreen));
      expect(screen.container.textContent).not.toContain('Rowan Test');

      setScope();
      const hidden = { ...member, scoreHidden: true, overallScore: null, profileReadiness: null,
        participationScore: null, followThrough: null, attention: null };
      route.workspace.mockResolvedValue({ organizationId: 'org-a', privacyThreshold: 25, members: [hidden] });
      await screen.rerender(createElement(Mi1AnalyticsScreen));
      await press(getExposed(screen.container, explorer));
      await act(async () => { finish({ organizationId: 'org-a', privacyThreshold: 25, members: [member] }); });
      expect(screen.container.textContent).toContain('Rowan Test');
      expect(screen.container.textContent).toContain(score.replace('73', '—'));
      expect(screen.container.textContent).not.toContain(score);
    } finally { await screen.unmount(); }
  });

  it.each(['hat', 'chapter', 'organization', 'person', 'authorizedRoles', 'organizationRoles', 'chapterRoles'])(
    'retires the previous name while the new %s read is pending and on failure', async field => {
    const screen = await open();
    try {
      let fail!: (reason: Error) => void;
      route.workspace.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
      setScope(field === 'person' ? 'b' : 'a', field === 'hat' ? 'admin' : 'steward',
        field === 'organization' ? 'org-b' : 'org-a', field === 'chapter' ? 'south' : 'north');
      if (field === 'authorizedRoles' || field === 'organizationRoles') route.app[field] = ['steward', 'member'];
      if (field === 'chapterRoles') route.app.chapterRoles = ['steward'];
      await screen.rerender(createElement(Mi1AnalyticsScreen));
      expect(screen.container.textContent).not.toContain('Rowan Test');
      expect(route.workspace).toHaveBeenCalledTimes(2);
      await act(async () => { fail(new Error('offline')); });
      expect(screen.container.textContent).not.toContain(score);
      expect(screen.container.textContent).toContain(lang === 'en' ? 'Organization analytics are unavailable' : 'La analítica de la organización no está disponible');
      const organizationId = String(route.app.organizationID);
      route.workspace.mockResolvedValue({ organizationId, privacyThreshold: 25, members: [] });
      route.snapshot.mockResolvedValue({ organizationId, privacyThreshold: 25 });
      await press(getExposed(screen.container, lang === 'en' ? 'Try again' : 'Reintentar'));
      await press(getExposed(screen.container, explorer));
      expect(screen.container.textContent).not.toContain('Rowan Test');
      expect(screen.container.textContent).toContain(lang === 'en' ? 'No worker signals yet' : 'Aún no hay señales de trabajadores');
    } finally { await screen.unmount(); }
  });
});

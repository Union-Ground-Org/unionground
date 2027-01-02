// @vitest-environment jsdom
import { act, createElement, type ReactNode, type Ref } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leadershipPulse, MEMBERSHIP_HIDDEN, type LeadershipHat } from '../lib/leadershipPulse';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { pulseHistoryWindow } from '../lib/pulseHistory';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import { resolveTheme } from '../theme/tokens';
const runtime = vi.hoisted(() => ({ unfocused: false, app: { mode: 'authenticated', session: { access_token: 'captured', user: { id: 'person-a' } }, organizationID: 'org-a', dashboard: { member: { chapterID: 'chapter-a' } }, sessionRestricted: false, authorizedRoles: [] as string[], previewHat: null as string | null, memberLanguage: 'en' as 'en' | 'es', confirmedMembershipScope: null as null | { organizationID: string; chapterID: string | null }[], organizationRoles: [] as string[] },
  chapterTerm: undefined as string | undefined, chaptersTerm: undefined as string | undefined, chapterScope: vi.fn<() => Promise<{ scope: string; chapters: unknown[] } | null>>(),
  load: vi.fn(), history: vi.fn(), push: vi.fn(), opening: 'week', preferenceFailed: false, theme: 'union-ground', listeners: new Set<(state: string) => void>(),
  readyRpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<unknown>>(),
  layoutRpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<unknown>>(), layoutClients: [] as unknown[], chartStatus: 'known' as 'pending' | 'failed' | 'known', os: 'ios' as 'ios' | 'android', charts: null as null | { id: string; title: string; pinned: boolean; figures: { rows: { label: string; value: number }[] } }[], focus: vi.fn(), reveal: vi.fn(),
}));
vi.mock('../services/leadershipPulse', () => ({ loadLeadershipPulse: runtime.load }));
vi.mock('../services/pulseHistory', () => ({ loadPulseHistory: runtime.history }));
vi.mock('./SavedPulseCharts', async () => { const { SheetRevealContext } = await import('../components/sheetReveal'); return { SavedChartSlot: ({ position, order, customize }: {
    position: string; order?: string[] | null; customize?: { open: boolean; close: () => void; render: (build: null) => ReactNode };
  }) => createElement('div', null, `Saved ${position}${order ? ` order [${order.join(',')}]` : ''}`,
    customize?.open ? createElement('div', { role: 'dialog' }, createElement('button', { onClick: customize.close }, 'Close'),
      createElement('h1', null, runtime.app.memberLanguage === 'es' ? 'Personaliza tu Pulso' : 'Customize your Pulse'), createElement(SheetRevealContext, { value: runtime.reveal }, customize.render(null))) : null),
  useSavedPulseCharts: () => runtime.charts, useSavedPulseChartsStatus: () => runtime.chartStatus,
}; });
vi.mock('../services/supabase', () => ({ createCapturedSessionRpcClient: () => ({ rpc: (...args: Parameters<typeof runtime.readyRpc>) => ({ abortSignal: () => runtime.readyRpc(...args) }) }), loadMobileAdminChapterScope: () => runtime.chapterScope() }));
vi.mock('../services/memberSwitches', async (importOriginal) => ({ ...(await importOriginal() as typeof import('../services/memberSwitches')), useMemberNavigationLabels: (options: { chapter?: boolean }) => options.chapter ? { chapterTerm: runtime.chapterTerm, chaptersTerm: runtime.chaptersTerm } : {} }));
vi.mock('../services/pulseLayout', async (importOriginal) => ({ ...(await importOriginal() as typeof import('../services/pulseLayout')),
  pulseLayoutClient: (session: unknown) => { runtime.layoutClients.push(session); return { rpc: (name: string, args: Record<string, unknown>) => runtime.layoutRpc(name, args) }; } }));
vi.mock('../state/AppProvider', () => ({ useApp: () => runtime.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', runtime.theme === 'union-ground-dark') }));
vi.mock('./PulseOpeningPreference', () => ({ usePulseOpening: () => ({ value: { opening: runtime.opening }, failed: runtime.preferenceFailed }) }));
vi.mock('../lib/chrome', () => ({ useNativeTabContentInset: () => 24, screenBottomInset: () => 0 }));
vi.mock('../components/PinnedHeader', () => ({ usePinnedHeaderChrome: () => ({}), useScreenNameAlreadySpoken: () => false }));
vi.mock('../components/TopChrome', () => ({ TopRamp: () => null }));
vi.mock('../components/NumberFlow', () => ({ NumberFlow: () => null }));
vi.mock('../components/charts', () => ({ ActivityRings: () => null, ClusterBadges: () => null, DonutChart: () => null, DualLineChart: () => null, PeriodBarChart: () => null, StackedAreaChart: () => null, TrendSpotlight: () => null }));
vi.mock('../data/demoChannels', () => ({ channelStore: { subscribe: () => () => {}, getVersion: () => 0 }, pollShares: () => [] }));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({}) }));
vi.mock('../services/haptics', () => ({ haptics: {} }));
vi.mock('./MemberPulseScreen', () => ({ default: () => createElement('span', null, 'Worker route') }));
vi.mock('./StewardPulseScreen', () => ({ default: () => createElement('span', null, 'Committee route') }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: ({ children }: { children?: unknown }) => children, useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('expo-router', async () => { const react = await import('react'); return { useRouter: () => ({ push: runtime.push }), useFocusEffect: (callback: () => (() => void) | void) => react.useEffect(() => (runtime.unfocused ? undefined : callback()), [callback]) }; });
vi.mock('react-native', async () => {
  const { createElement: h } = await import('react');
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  return { View: ({ children, ref }: { children?: ReactNode; ref?: Ref<HTMLDivElement> }) => h('div', { ref }, children), Text: text, ScrollView: text, Modal: ({ children }: { children?: ReactNode }) => h('div', { role: 'dialog' }, children),
    Pressable: ({ children, onPress, accessibilityLabel }: { children?: ReactNode; onPress: () => void; accessibilityLabel?: string }) => h('button', { onClick: onPress, 'aria-label': accessibilityLabel }, children),
    StyleSheet: { create: <T,>(value: T) => value }, useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
    Platform: { get OS() { return runtime.os; }, select: <T,>(options: { ios?: T; android?: T; default?: T }) => options[runtime.os] ?? options.default },
    AccessibilityInfo: { sendAccessibilityEvent: (node: unknown, kind: string) => runtime.focus(node, kind) },
    AppState: { addEventListener: (_: string, listener: (state: string) => void) => { runtime.listeners.add(listener); return { remove: () => runtime.listeners.delete(listener) }; } },
  };
});
vi.mock('react-native-svg', async () => { const h = (await import('react')).createElement; return { default: ({ children }: { children?: ReactNode }) => h('svg', null, children), Line: () => null, Path: () => null, Rect: () => null, Text: () => null }; });
vi.mock('../components/ui', async () => {
  const { createElement: h } = await import('react');
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  return { Body: text, Heading: text, Card: text, StatusPill: ({ label }: { label: string }) => h('span', { 'data-pill': 'status' }, label),
    Notice: ({ children, accessibilityRole }: { children: string; accessibilityRole?: string }) => h('div', { role: accessibilityRole }, children),
    Screen: ({ children, onRefresh }: { children?: ReactNode; onRefresh: () => void }) => h('div', null, h('button', { onClick: onRefresh }, 'Pull to refresh'), children), Button: ({ label, accessibilityLabel, onPress, disabled, focusRef }: { label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; focusRef?: (node: unknown) => void }) => h('button', { onClick: onPress, disabled, 'aria-label': accessibilityLabel, ref: focusRef }, label), StateMessage: ({ title, body, action, loading }: { title: string; body: string; action?: ReactNode; loading?: boolean }) => h('div', loading ? { 'data-loading': 'true' } : null, title, body, action) };
});
import LeadershipPulseScreen from './LeadershipPulseScreen';
import PulseScreen from './PulseScreen';

// #12874 area 7: a portfolio row keeps its parts together with no-break spaces; read it as spoken.
const asRead = (text: string | null | undefined) => (text ?? '').replace(/\u00a0/gu, ' ');
let root: Root, host: HTMLDivElement;
const date = new Date('2026-11-01T12:00:00-05:00');
function result(hat: LeadershipHat = 'advisor', count = 2) { return leadershipPulse(hat, { floors: { privacy: 25, chapterHealth: 25 }, health: { error: null, data: Array.from({ length: count }, (_, index) => ({ chapterName: `Tamarack campaign ${String(index).padStart(2, '0')}`, memberCount: 25, cohortProtected: false, measuredOn: '2026-10-31', score: 50 })) } }, date); }
async function render(hat: LeadershipHat = 'advisor') { await act(async () => { root.render(createElement(LeadershipPulseScreen, { hat })); }); }
async function click(label: string) { const button = Array.from(host.querySelectorAll('button')).find((row) => row.textContent === label || row.getAttribute('aria-label') === label); expect(button, label).toBeTruthy(); await act(async () => { button!.click(); }); }
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  vi.resetAllMocks(); runtime.listeners.clear(); runtime.opening = 'week'; runtime.preferenceFailed = false; runtime.theme = 'union-ground';
  runtime.app.mode = 'authenticated'; runtime.app.session = { access_token: 'captured', user: { id: 'person-a' } }; runtime.app.organizationID = 'org-a'; runtime.app.dashboard = { member: { chapterID: 'chapter-a' } }; runtime.app.sessionRestricted = false; runtime.app.authorizedRoles = []; runtime.app.previewHat = null; runtime.app.memberLanguage = 'en'; runtime.app.confirmedMembershipScope = null; runtime.app.organizationRoles = []; runtime.chapterTerm = undefined; runtime.chaptersTerm = undefined;
  runtime.chapterScope.mockResolvedValue({ scope: 'organization', chapters: [{ id: 'chapter-a' }] });
  runtime.load.mockResolvedValue(result()); runtime.history.mockResolvedValue({ cards: [], canLoadOlder: false });
  runtime.layoutClients = []; runtime.charts = null; runtime.chartStatus = 'known'; runtime.os = 'ios'; vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { callback(); return 0; });
  runtime.layoutRpc.mockImplementation(async (name: string) => name === 'get_pulse_layout' ? { data: { customized: false, entries: [], options: ['fixed:health'] }, error: null } : { data: null, error: null });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
describe('native leadership Pulse', () => {
  it('explains withheld membership in Spanish without displaying protected counts', async () => {
    runtime.app.memberLanguage = 'es';
    runtime.load.mockResolvedValue(leadershipPulse('president', {
      floors: { privacy: 25, chapterHealth: 25 },
      overview: { error: null, data: { memberCount: 247, newThisYear: 9 } },
    }, date));
    await render('president');

    const card = host.querySelector('button[aria-label^="Membresía de la campaña."]');
    expect(card?.textContent).toContain(MEMBERSHIP_HIDDEN.es);
    expect(card?.textContent).toContain('Solo se muestran totales de la campaña o de la organización.');
    expect(card?.textContent).not.toMatch(/\b(?:247|9)\b/);
  });

  it.each<LeadershipHat>(['coordinator', 'admin'])('uses Spanish for the %s weekly history', async (hat) => {
    runtime.app.memberLanguage = 'es';
    runtime.load.mockResolvedValue(result(hat));
    runtime.history.mockResolvedValue(pulseHistoryWindow({
      locked: false, privacyFloor: 25, since: '2026-11-02',
      series: [{ level: 'chapter', measure: 'meeting_checkins', direction: 'up',
        points: [{ week: '2026-11-02', value: 27, recorded: true }] }],
    }));
    await render(hat);
    expect(host.textContent).toContain('Asistencia a reuniones por semana');
    expect(host.textContent).toContain('Desde la semana del 2 nov');
  });

  it.each<[NativeLanguage, string, string, string, string]>([
    ['en', 'Collective workload', 'Last completed quarter · Q3 2026', 'Rebalance pending work', 'Recorded campaign average 4. 90th percentile 20.'],
    ['es', 'Carga de trabajo conjunta', 'Último trimestre completado · T3 de 2026', 'Redistribuir trabajo pendiente', 'Promedio registrado de la campaña de 4. Percentil 90 de 20.'],
  ])('explains the Collective workload reporting period on the card and in This week in %s', async (language, title, period, prompt, figures) => {
    runtime.app.memberLanguage = language;
    runtime.load.mockResolvedValue(leadershipPulse('coordinator', {
      floors: { privacy: 25, chapterHealth: 25 },
      workload: { error: null, data: { enoughData: true, submittersBand: '25-49', period: '2026-Q3', categories: [{ key: 'pending', avg: 4, p90: 20 }] } },
    }, date));

    await render('coordinator');

    const chart = host.querySelector(`button[aria-label^="${title}."]`);
    expect.soft(chart?.textContent).toContain(period);
    expect.soft(host.textContent).toContain(prompt);
    expect(host.textContent).toContain(`${period}. ${figures}`);
  });
  it('shows the Spanish timestamp and opens the Campaign lead desk for the general weekly prompt', async () => {
    runtime.app.memberLanguage = 'es';
    runtime.preferenceFailed = true;
    runtime.history.mockRejectedValue(new Error('offline'));
    runtime.load.mockResolvedValue(leadershipPulse('coordinator', {}, date));
    await render('coordinator');
    expect.soft(host.textContent).toContain('Actualizado: 1 nov 2026, 12:00 p. m. EST');
    expect.soft(host.textContent).toContain('Esta semana');
    expect.soft(host.textContent).toContain('No se pudo comprobar tu elección de apertura.');
    expect.soft(host.textContent).toContain('No se cargó el historial semanal.');
    await click('Abrir tu área');
    expect(runtime.push).toHaveBeenCalledWith('/feature/coordinator');
  });
  it.each([
    { language: 'en', hat: 'admin', enrollment: true, prompt: 'Check two-step enrollment',
      detail: '33 staff accounts need enrollment.', directions: 'On the website, open Admin, then Two-step sign-in status.' },
    { language: 'es', hat: 'admin', enrollment: true, prompt: 'Revisar la activación de la verificación en dos pasos',
      detail: '33 cuentas del personal necesitan activar la verificación.', directions: 'En el sitio web, abre Administrador/a y luego Estado del inicio en dos pasos.' },
    { language: 'en', hat: 'admin', prompt: 'Review the Admin desk',
      detail: 'Private, hidden or unavailable lists may still need attention. Pulse does not treat them as zero.',
      directions: 'On the website, open Workspace admin and look for Needs your attention.' },
    { language: 'es', hat: 'admin', prompt: 'Revisar el área de administración',
      detail: 'Las listas privadas, ocultas o no disponibles aún pueden requerir atención. Pulso no las cuenta como si estuvieran vacías.',
      directions: 'En el sitio web, abre Administración de la campaña y busca Requiere tu atención.' },
    { language: 'en', hat: 'coordinator', prompt: 'Rebalance continuing education',
      detail: 'Recorded campaign average 4. 90th percentile 20.',
      directions: 'Review these figures with your campaign team and agree on how to share the work.' },
    { language: 'es', hat: 'coordinator', prompt: 'Redistribuir formación continua',
      detail: 'Promedio registrado de la campaña de 4. Percentil 90 de 20.',
      directions: 'Revisa estas cifras con el equipo de tu campaña y acuerden cómo repartir el trabajo.' },
  ] satisfies { language: NativeLanguage; hat: LeadershipHat; enrollment?: boolean; prompt: string; detail: string; directions: string }[])(
    'shows directions without a navigation control for $prompt ($language)', async ({ language, hat, enrollment, prompt, detail, directions }) => {
      runtime.app.memberLanguage = language;
      runtime.load.mockResolvedValue(leadershipPulse(hat, {
        floors: { privacy: 25, chapterHealth: 25 },
        mfa: enrollment ? { error: null, data: { staffTotal: 66, staffEnrolled: 33 } } : undefined,
        workload: { error: null, data: { enoughData: true, submittersBand: '25-49', period: '2026-Q3', categories: [{ key: 'ce_activities', avg: 4, p90: 20 }] } },
      }, date));
      await render(hat);

      const week = Array.from(host.querySelectorAll('div')).find((element) => element.textContent === prompt)?.parentElement;
      expect(week?.textContent).toContain(detail);
      expect.soft(week?.querySelectorAll('button, a')).toHaveLength(0);
      expect.soft(week?.textContent).toContain(directions);
    },
  );
  it.each<[NativeLanguage, string, string, string, string, [string, string]]>([
    ['en', 'Issue flow', 'Issues without a committee member', 'Up to 200 of the most recently updated issues you can see in Tamarack Harbor', 'Close chart',
      ['Current statuses of issues in the selected campaign.', 'Active issues without an assigned committee member in the selected campaign.']],
    ['es', 'Flujo de asuntos', 'Asuntos sin miembro del comité', 'Hasta 200 de los asuntos actualizados más recientemente que puedes ver en Tamarack Harbor', 'Cerrar gráfico',
      ['Estados actuales de los asuntos de la campaña seleccionada.', 'Asuntos activos sin miembro del comité en la campaña seleccionada.']],
  ])('explains the campaign and shared issue window on both cards and charts in %s', async (language, flow, unassigned, period, close, counted) => {
    runtime.app.memberLanguage = language;
    const cases = Array.from({ length: 200 }, (_, index) => ({
      status: index < 60 ? 'active' : 'resolved',
      user_id: `fixture-member-${index}`, chapter_id: 'chapter-a', steward_user_id: null,
    }));
    runtime.load.mockResolvedValue(leadershipPulse('coordinator', {
      floors: { privacy: 25, chapterHealth: 25 },
      cases: { data: cases, error: null },
      chapterName: 'Tamarack Harbor',
    }, date));

    await render('coordinator');
    const charts = [
      { title: flow, source: counted[0], close },
      // One figure has no chart, so its sheet closes with a plain Close.
      { title: unassigned, source: counted[1], close: language === 'es' ? 'Cerrar' : 'Close' },
    ];
    for (const { title, source, close } of charts) {
      const chart = host.querySelector<HTMLButtonElement>(`button[aria-label^="${title}."]`);
      expect(chart).not.toBeNull();
      expect.soft(chart?.textContent).toContain(period);
      await act(async () => { chart!.click(); });
      const expanded = host.querySelector('[role="dialog"]');
      expect(expanded?.textContent).toContain(period);
      expect(expanded?.textContent).toContain(source);
      await click(close);
    }
  });
  it('adds stored weekly trends for the held hat', async () => {
    runtime.history.mockResolvedValue({ canLoadOlder: false, cards: [{ id: 'history-chapter-meeting_checkins', title: 'Meeting check-ins by week', category: 'meetings', period: 'Since the week of Nov 2 · ET', countedFrom: 'stored weeks.', notCounted: 'Drafts excluded.', rows: [{ label: 'Nov 2', value: 27 }], message: 'Up from the week before.' }] });
    await render();
    expect(runtime.history).toHaveBeenCalledWith(runtime.app.session, expect.any(String), 12, expect.any(AbortSignal));
    expect(host.textContent).toContain('Meeting check-ins by week');
    runtime.history.mockRejectedValue(new Error('offline')); await click('Pull to refresh');
    expect(host.textContent).toContain('Weekly history didn’t load');
  });
  it.each(['union-ground', 'union-ground-dark'])('opens the dated weekly answer, tier words and chart/table expansion in %s', async (theme) => {
    runtime.theme = theme; await render();
    expect(host.textContent!.indexOf('Saved pinned')).toBeLessThan(host.textContent!.lastIndexOf('This week'));
    expect(host.textContent).toContain('Saved catalogue');
    expect(host.textContent).toContain('Lowest recorded health: Tamarack campaign 00'); expect(host.textContent).toContain('Updated Nov 1, 2026, 12:00 PM EST');
    for (const label of ['Critical', 'Concerning', 'Moderate', 'Healthy', 'Excellent']) expect(host.textContent).toContain(label);
    await click('Open your desk'); expect(runtime.push).toHaveBeenCalledWith('/feature/chapter-health');
    // The shared Mock A frame (#8926) reaches the leadership cards too.
    expect(host.querySelector('[aria-label="Campaign health portfolio. Expand chart"]')?.textContent).toContain('Tap to expand ›');
    await click('Campaign health portfolio. Expand chart'); expect(host.querySelector('[role=dialog]')?.textContent).toContain('What this does not count');
    // #12818: health scores are named bars on a 0-100 track, their own table, so the sheet offers no Table view.
    expect(asRead(host.querySelector('[role=dialog]')?.textContent)).toContain('Tamarack campaign 00'); await click('Close');
    await click('Pull to refresh'); expect(runtime.load).toHaveBeenCalledTimes(2);
  });
  it('shows the Spanish health tiers in the weekly summary, legend and expanded portfolio', async () => {
    runtime.app.memberLanguage = 'es';
    await render();
    expect.soft(host.textContent).toContain('Puntuación de salud más baja registrada: Tamarack campaign 00');
    expect(host.textContent).toContain('Moderado · 50/100');
    // #12818: the shared measurement day is said once, under the title.
    expect(asRead(host.textContent)).toContain('Tamarack campaign 00 · Moderado');
    expect(asRead(host.textContent)).toContain('Medición del 31 oct 2026'); // ledger 1496: the period shows once above, so only the date stays on the card
    // The band key sits inside the portfolio card, one row of five, each with its range.
    expect(host.textContent).not.toContain('Niveles de salud');
    for (const label of ['Crítico0–24', 'Preocupante25–44', 'Moderado45–64', 'Saludable65–84', 'Excelente85–100']) {
      expect(host.textContent).toContain(label);
    }
    await click('Salud de las campañas. Ampliar gráfico');
    const table = host.querySelector('[role=dialog]');
    expect(table?.textContent).toContain('Salud de las campañas');
    expect(asRead(table?.textContent)).toContain('Tamarack campaign 00 · Moderado');
    expect(table?.textContent).toContain('Crítico, Preocupante, Moderado, Saludable y Excelente');
    expect(host.textContent).not.toMatch(/\b(?:Critical|Concerning|Moderate|Healthy|Excellent)\b/);
  });
  it.each<[NativeLanguage, string, string, string, string, string]>([
    ['en', 'Staff access', 'Review access reports', '115 open sign-in reports need an Admin. The count is uncapped and no individual is named here.', 'On the website, open Admin, then Failed sign-in inbox.', 'Expand chart'],
    ['es', 'Acceso del personal', 'Revisar informes de acceso', '115 informes abiertos de inicio de sesión requieren la atención de quien sea Administrador/a. El recuento no tiene límite y aquí no se identifica a nadie.', 'En el sitio web, abre Administrador/a y luego Bandeja de inicios fallidos.', 'Ampliar gráfico'],
  ])('shows the access-report count and website instructions without a navigation control in %s', async (language, title, prompt, detail, instructions, expand) => {
    runtime.app.memberLanguage = language;
    runtime.load.mockResolvedValue(leadershipPulse('admin', {
      floors: { privacy: 25, chapterHealth: 25 },
      mfa: { error: null, data: { staffTotal: 66, staffEnrolled: 33 } },
      logins: { error: null, data: { openCount: 115, verifiedSubjects: 25 } },
    }, date));
    await render('admin');
    const week = Array.from(host.querySelectorAll('div')).find((element) => element.textContent === prompt)?.parentElement;
    expect(week?.textContent).toContain(detail);
    expect.soft(week?.querySelectorAll('button, a')).toHaveLength(0);
    expect.soft(week?.textContent).toContain(instructions);
    // Record 12808 (android-admin-091): work waiting on the admin carries a due pill.
    expect(week?.querySelector('[data-pill="status"]')?.textContent).toBe(language === 'en' ? 'Needs attention' : 'Necesita atención');
    await click(`${title}. ${expand}`);
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain(title);
    expect(runtime.push).not.toHaveBeenCalled();
  });
  it('pages a capped portfolio and keeps the existing charts-first preference', async () => {
    runtime.opening = 'charts'; runtime.load.mockResolvedValue(result('advisor', 25)); await render();
    expect(host.textContent).not.toContain('Lowest recorded health:'); await click('Show This week'); expect(host.textContent).toContain('Lowest recorded health:'); await click('Hide This week');
    expect(host.textContent).toContain('Campaign page 1 of 2'); expect(asRead(host.textContent)).not.toContain('Tamarack campaign 24');
    await click('Next campaigns'); expect(asRead(host.textContent)).toContain('Tamarack campaign 24'); expect(asRead(host.textContent)).not.toContain('Tamarack campaign 00');
    await click('Previous campaigns'); expect(asRead(host.textContent)).toContain('Tamarack campaign 00');
  });
  it('retries failures without treating private or unreadable lists as zero', async () => {
    runtime.load.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(leadershipPulse('admin', {}, date)); await render('admin');
    expect(host.textContent).toContain('Leadership Pulse could not load'); await click('Retry leadership Pulse');
    expect(host.textContent).toContain('does not treat them as zero'); expect(host.textContent).toContain('These figures didn’t load');
    expect(host.textContent).toContain('Review the Admin desk');
  });
  // Tooling ledger 1496 (#13685): the advisor's health card is its only
  // card, so its period shows once under the Pulse title and the card keeps only
  // the shared measurement date, never the period a second time.
  it('keeps only the measurement date on the Advisor health card when its period shows once', async () => {
    await render();
    const period = 'Latest measurement for each campaign shown';
    const card = host.querySelector('[aria-label="Campaign health portfolio. Expand chart"]');
    expect(card?.textContent).toContain('Measured Oct 31, 2026');
    expect(card?.textContent).not.toContain(period);
    expect(host.textContent!.split(period)).toHaveLength(2);
  });

  it('withdraws data/sheets in the background and ignores a late previous-account response', async () => {
    await render(); await click('Campaign health portfolio. Expand chart');
    await act(async () => { for (const listener of runtime.listeners) listener('background'); });
    expect(host.textContent).not.toContain('Tamarack campaign'); expect(host.querySelector('[role=dialog]')).toBeNull();
    await act(async () => { for (const listener of [...runtime.listeners]) listener('active'); }); expect(host.textContent).toContain('Tamarack campaign');
    let resolve!: (value: ReturnType<typeof result>) => void; runtime.load.mockReturnValueOnce(new Promise<ReturnType<typeof result>>((done) => { resolve = done; }));
    await click('Pull to refresh'); runtime.app.session = { access_token: 'other', user: { id: 'person-b' } }; runtime.app.organizationID = 'org-b';
    runtime.load.mockResolvedValue(leadershipPulse('admin', {}, date)); await render('admin');
    await act(async () => { resolve(result()); }); expect(host.textContent).not.toContain('Tamarack campaign');
    expect(runtime.load.mock.calls.at(-1)?.[3]).toBe('chapter-a');
  });
  it('keeps signed-out-of-workspace and restricted states free of invented or previous figures', async () => {
    runtime.app.mode = 'booting'; await render(); expect(host.textContent).not.toContain('Tamarack campaign'); expect(runtime.load).not.toHaveBeenCalled();
    runtime.app.mode = 'authenticated'; runtime.app.sessionRestricted = true; await render(); expect(runtime.load).not.toHaveBeenCalled();
    runtime.app.sessionRestricted = false; runtime.preferenceFailed = true; runtime.opening = 'charts'; await render(); expect(host.textContent).toContain('opening choice could not be checked'); expect(host.textContent).toContain('This week');
    await click('Pull to refresh'); expect(runtime.load).toHaveBeenCalledTimes(2);
  });
  it.each<[LeadershipHat, string]>([
    ['coordinator', 'líder de campaña'],
    ['advisor', 'Asesor/a'],
    ['admin', 'Administrador/a'],
    ['president', 'Presidencia de campaña'],
    ['vp', 'Presidencia de campaña'],
  ])('names the %s role in Spanish in the Pulse subtitle', async (hat, label) => {
    runtime.app.memberLanguage = 'es';
    runtime.load.mockResolvedValue(result(hat));
    await render(hat);
    expect(host.textContent).toContain(`${label.charAt(0).toUpperCase()}${label.slice(1)} · Totales de la campaña y de la organización`);
  });

  it('shows leadership and missing-workspace state without calling the figure reads', async () => {
    runtime.app.dashboard = null as never; await render('vp'); expect(host.textContent).toContain('Campaign chair · '); expect(host.textContent).not.toContain('VP'); expect(host.textContent).toContain('getting ready'); expect(runtime.load).not.toHaveBeenCalled();
  });
  it('loads the organization-wide Advisor portfolio without a selected campaign', async () => {
    runtime.app.dashboard = { member: { chapterID: null } } as never; await render('advisor');
    expect(runtime.load).toHaveBeenCalledWith(runtime.app.session, 'advisor', 'org-a', null, expect.any(AbortSignal));
    // Weekly history is per chapter: no read, and no failure notice.
    expect(runtime.history).not.toHaveBeenCalled(); expect(host.textContent).not.toContain('Weekly history didn’t load');
    expect(host.textContent).toContain('Tamarack campaign 00'); expect(host.textContent).not.toContain('Choose a campaign');
  });
  // #9594: a person in no chapter has nothing to select on Home.
  it.each<[NativeLanguage, string, string]>([
    ['en', 'You’re not in a campaign yet', 'Leadership figures are counted for one campaign. An organization Admin adds workers to a campaign.'],
    ['es', 'Todavía no estás en una campaña', 'Las cifras de liderazgo se cuentan para una campaña. Quien sea Administrador/a de la organización añade a los trabajadores a una campaña.'],
  ])('tells a %s reader in no campaign what Pulse needs instead of sending them to Home', async (language, title, body) => {
    runtime.app.memberLanguage = language; runtime.app.dashboard = { member: { chapterID: null } } as never; runtime.app.confirmedMembershipScope = [{ organizationID: 'org-a', chapterID: null }];
    await render('president');
    expect(host.textContent).toContain(title); expect(host.textContent).toContain(body);
    expect(host.textContent).not.toContain('Choose a campaign'); expect(host.textContent).not.toContain('Elige una campaña'); expect(host.textContent).not.toContain('Home');
    expect(runtime.load).not.toHaveBeenCalled(); expect(runtime.chapterScope).not.toHaveBeenCalled();
  });
  // #11793: the website renames Organization & chapters and Add chapter with the same terms.
  it('names the setup labels with the organization campaign terms for an administrator of an organization with no campaigns', async () => {
    runtime.app.dashboard = { member: { chapterID: null } } as never; runtime.app.confirmedMembershipScope = [{ organizationID: 'org-a', chapterID: null }];
    runtime.app.organizationRoles = ['admin']; runtime.chapterTerm = 'Local'; runtime.chaptersTerm = 'Locals'; runtime.chapterScope.mockResolvedValue({ scope: 'organization', chapters: [] });
    await render('admin');
    expect(host.textContent).toContain('This organization has no locals yet');
    expect(host.textContent).toContain('Leadership figures are counted for one local. On the website, open Organization & locals under Admin and choose Add local.');
    expect(host.textContent).not.toContain('chapter');
    expect(runtime.load).not.toHaveBeenCalled();
  });
  it('renames only the singular setup label when the organization saved no plural term, as the website does', async () => {
    runtime.app.dashboard = { member: { chapterID: null } } as never; runtime.app.confirmedMembershipScope = [{ organizationID: 'org-a', chapterID: null }];
    runtime.app.organizationRoles = ['admin']; runtime.chapterTerm = 'Local'; runtime.chapterScope.mockResolvedValue({ scope: 'organization', chapters: [] });
    await render('admin');
    expect(host.textContent).toContain('This organization has no campaigns yet');
    expect(host.textContent).toContain('Leadership figures are counted for one local. On the website, open Organization & campaigns under Admin and choose Add local.');
  });
  it('keeps the choose-a-chapter message while the membership read has not confirmed an organization-only row', async () => {
    runtime.app.dashboard = { member: { chapterID: null } } as never; runtime.app.confirmedMembershipScope = [{ organizationID: 'org-other', chapterID: null }];
    await render('president');
    expect(host.textContent).toContain('Choose a campaign to see these figures'); expect(host.textContent).not.toContain('not in a campaign yet');
  });
  it.each<LeadershipHat>(['president', 'vp', 'coordinator', 'admin'])('tells a chapterless %s to choose a campaign instead of painting a blank Pulse', async (hat) => {
    runtime.app.dashboard = { member: { chapterID: null } } as never; await render(hat);
    expect(host.textContent).toContain('Choose a campaign to see these figures'); expect(host.textContent).not.toContain('getting ready');
    await click('Pull to refresh');
    expect(runtime.load).not.toHaveBeenCalled(); expect(host.textContent).not.toContain('Checking your current role');
  });
  // #12782 (audit android-coordinator-020): until the screen is focused and its
  // read starts, the Pulse said nothing at all under its title.
  it.each<LeadershipHat>(['coordinator', 'president'])('says the %s Pulse is checking, never a blank page, before its read starts', async (hat) => {
    runtime.unfocused = true;
    try {
      await render(hat);
      expect(runtime.load).not.toHaveBeenCalled();
      expect(host.textContent).toContain('Checking your current role and reporting populations…');
      // #12805 (ios-coordinator-198): the shared loading form with skeleton cards, not a bare line.
      expect(host.querySelector('[data-loading="true"]')?.textContent).toContain('Your charts appear here once the figures arrive.');
    } finally { runtime.unfocused = false; }
  });
  // #9459 M3-2: a read that never answers used to keep "Checking your
  // current role and reporting populations…" on screen for good.
  it('ends a hung read at the deadline with the failure and Retry, stops it, and ignores its late reply', async () => {
    vi.useFakeTimers();
    let answer!: (value: ReturnType<typeof result>) => void; runtime.load.mockReturnValueOnce(new Promise<ReturnType<typeof result>>((done) => { answer = done; }));
    await render();
    expect(host.textContent).toContain('Checking your current role and reporting populations…');
    const signal = runtime.load.mock.calls[0]![4] as AbortSignal; expect(signal.aborted).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    expect(host.textContent).not.toContain('Checking your current role and reporting populations…');
    expect(host.textContent).toContain('Leadership Pulse could not load'); expect(signal.aborted).toBe(true);
    await act(async () => { answer(result('advisor', 1)); });
    expect(host.textContent).not.toContain('Tamarack campaign 00');
    await click('Retry leadership Pulse'); await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(host.textContent).toContain('Tamarack campaign 00'); expect(host.textContent).not.toContain('Leadership Pulse could not load');
  });
  it('does not paint a late failure after the app goes to the background', async () => {
    let reject!: (reason: Error) => void; runtime.load.mockReturnValueOnce(new Promise<ReturnType<typeof result>>((_, fail) => { reject = fail; }));
    await render(); await act(async () => { for (const listener of runtime.listeners) listener('background'); reject(new Error('old account')); });
    expect(host.textContent).not.toContain('Leadership Pulse could not load');
  });
});

const C1 = '11111111-1111-4111-8111-111111111111';
const OPTIONS = ['fixed:actions', 'fixed:outcomes', 'fixed:poll', 'fixed:membership', 'fixed:meetings', 'fixed:turnout', 'fixed:reach', 'fixed:history-chapter-meeting_checkins', `saved:${C1}`];
const TITLES: Record<'membership' | 'meetings' | 'turnout' | 'reach', string> = { membership: 'Campaign membership', meetings: 'Can the campaign act?', turnout: 'Latest vote turnout', reach: 'Your published notice reach' };
type Entry = { key: string; pinned: boolean };
const entry = (key: string, pinned = false): Entry => ({ key, pinned });
// The standard set as entries: the cards and built charts drawn, then every
// other offered key, so no entry depends on what has loaded yet.
const EXTRA = ['fixed:actions', 'fixed:outcomes', 'fixed:poll', 'fixed:history-chapter-meeting_checkins'].map((key) => entry(key));
const STANDARD = [...['fixed:membership', 'fixed:meetings', 'fixed:turnout', 'fixed:reach', `saved:${C1}`].map((key) => entry(key)), ...EXTRA];
// Membership and meetings have figures; turnout is withheld under the floor and
// reach has nothing recorded, so neither may be drawn on a saved layout.
function president() {
  return leadershipPulse('president', { floors: { privacy: 25, chapterHealth: 25 },
    overview: { error: null, data: { memberCount: 60, newThisYear: 30, turnout: { totalVotes: 10, quorumTarget: 30 } } },
    events: { error: null, data: [{ id: 'e1', title: 'October meeting' }] }, quorum: { error: null, data: [{ eventId: 'e1', checkedIn: 30, quorum: 40 }] },
    notices: { error: null, data: [] }, receipts: { error: null, data: [] } }, date);
}
function withReach() {
  return leadershipPulse('president', { floors: { privacy: 25, chapterHealth: 25 },
    overview: { error: null, data: { memberCount: 60, newThisYear: 30, turnout: { totalVotes: 10, quorumTarget: 30 } } }, events: { error: null, data: [] }, quorum: { error: null, data: [] },
    notices: { error: null, data: [{ id: 'n1', title: 'Contract vote', state: 'published', own: true, retractedAt: null }] }, receipts: { error: null, data: [{ id: 'n1', readCount: 30, audienceCount: 60 }] } }, date);
}
function answer(customized: boolean, entries: Entry[] = [], options = OPTIONS) { return { data: { customized, entries, options }, error: null }; }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }
function serve(read: () => unknown, write: (args: Record<string, unknown>) => unknown = () => ({ data: null, error: null })) {
  runtime.layoutRpc.mockImplementation((name: string, args: Record<string, unknown>) => Promise.resolve(name === 'get_pulse_layout' ? read() : write(args)));
}
const calls = (name: string) => runtime.layoutRpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args);
const saves = () => calls('save_pulse_layout').map((args) => args.p_entries);
function outside() { const copy = host.cloneNode(true) as HTMLElement; copy.querySelectorAll('[role=dialog]').forEach((node) => node.remove()); return copy.textContent ?? ''; }
function drawn() { return Object.entries(TITLES).filter(([, title]) => Array.from(host.querySelectorAll('button')).some((button) => !button.closest('[role=dialog]') && (button.getAttribute('aria-label') ?? '').endsWith(`${title}. Expand chart`)))
  .map(([id, title]): [string, number] => [id, Array.from(host.querySelectorAll('button')).findIndex((button) => !button.closest('[role=dialog]') && (button.getAttribute('aria-label') ?? '').endsWith(`${title}. Expand chart`))])
  .sort((a, b) => a[1] - b[1]).map(([id]) => id); }
const sheet = () => host.querySelector('[role=dialog]')?.textContent ?? '';
const focused = () => (runtime.focus.mock.calls.at(-1)?.[0] as HTMLElement | undefined)?.getAttribute('aria-label') ?? (runtime.focus.mock.calls.at(-1)?.[0] as HTMLElement | undefined)?.textContent;
async function background() { await act(async () => { for (const listener of [...runtime.listeners]) listener('background'); }); }
async function resume() { await act(async () => { for (const listener of [...runtime.listeners]) listener('active'); }); }
async function settle() { await act(async () => { for (let index = 0; index < 8; index += 1) await Promise.resolve(); }); }

describe('native leadership Pulse layout (#8927 slice 3)', () => {
  beforeEach(() => { runtime.load.mockResolvedValue(president()); runtime.charts = [{ id: C1, title: 'My built chart', pinned: false, figures: { rows: [{ label: '2026-11', value: 30 }] } }]; serve(() => answer(false)); });
  it('reads this person’s layout for the selected campaign and hat, and leaves the standard Pulse as it was', async () => {
    await render('president');
    expect(calls('get_pulse_layout')).toEqual([{ p_chapter_id: 'chapter-a', p_hat: 'president' }]);
    expect(runtime.layoutClients).toEqual([runtime.app.session]);
    expect(drawn()).toEqual(['membership', 'meetings', 'turnout', 'reach']);
    expect(outside()).toContain('Saved catalogue'); expect(outside()).not.toContain('order ['); expect(outside()).not.toContain('Pinned on your Pulse');
    expect(outside()).toContain('Customize your Pulse'); expect(saves()).toEqual([]);
  });
  it('offers only server-authorized ready charts and saves a selected poll in the normal layout', async () => {
    const key = 'ready:meeting-night-poll';
    runtime.readyRpc.mockResolvedValue({ data: { state: 'withheld' }, error: null });
    serve(() => answer(false, [], [...OPTIONS, key]));
    await render('president'); await click('Customize your Pulse');
    expect(runtime.readyRpc).not.toHaveBeenCalled();
    expect(host.querySelector('[aria-label="Add Notice reach to your Pulse"]')).toBeNull();
    await click('Add Meeting night poll to your Pulse'); await settle();
    expect(saves()).toEqual([[...STANDARD.filter(({ key }) => key !== 'fixed:poll'), entry(key)]]);
    await click('Pin Meeting night poll above This week'); await settle();
    expect(saves().at(-1)).toContainEqual(entry(key, true));
    expect(runtime.readyRpc).toHaveBeenCalledWith('get_pulse_meeting_poll');
    expect(runtime.readyRpc).not.toHaveBeenCalledWith('get_pulse_notice_reach');
    expect(outside()).toContain('These figures are withheld to protect workers’ privacy.');
    expect(outside().indexOf('Meeting night poll')).toBeLessThan(outside().lastIndexOf('This week'));
    await click('Take Meeting night poll off your Pulse'); await settle();
    await click('Put Meeting night poll back'); await settle();
    expect(saves().at(-1)).toContainEqual(entry(key, true));
  });
  it('adds monthly worker actions under workers without replacing the organization activity card', async () => {
    const key = 'ready:member-actions';
    runtime.readyRpc.mockResolvedValue({ data: { state: 'ready', chapterId: 'chapter-a', rows: [{ month: '2026-11', value: 43 }] }, error: null });
    serve(() => answer(true, STANDARD, [...OPTIONS, key]));
    await render('president'); await click('Customize your Pulse');
    expect(sheet()).toContain('WorkersWorker actions');
    expect(runtime.readyRpc).not.toHaveBeenCalled();
    await click('Add Worker actions to your Pulse'); await settle();
    expect(saves().at(-1)).toEqual([...STANDARD, entry(key)]);
    expect(runtime.readyRpc).toHaveBeenCalledWith('get_pulse_member_actions', { p_chapter_id: 'chapter-a', p_hat: 'president' });
    expect(outside()).toContain('Worker actions');
  });

  // #13551: offered only when the server names the key, under Members.
  it.each([
    ['ready:steward-coverage', 'Committee coverage', 'get_pulse_steward_coverage'], ['ready:engagement-score', 'Engagement score', 'get_pulse_engagement_score'],
  ])('adds %s under workers and asks for it only once it is on the Pulse', async (key, title, name) => {
    runtime.readyRpc.mockResolvedValue({ data: { state: 'withheld' }, error: null });
    await render('vp'); await click('Customize your Pulse');
    expect(host.querySelector(`[aria-label="Add ${title} to your Pulse"]`)).toBeNull();
    serve(() => answer(false, [], [...OPTIONS, key]));
    act(() => root.unmount()); root = createRoot(host);
    await render('vp'); await click('Customize your Pulse');
    expect(sheet()).toContain(`Workers${title}`);
    expect(runtime.readyRpc).not.toHaveBeenCalled();
    await click(`Add ${title} to your Pulse`); await settle();
    expect(saves().at(-1)).toEqual([...STANDARD, entry(key)]);
    expect(runtime.readyRpc).toHaveBeenCalledWith(name, { p_chapter_id: 'chapter-a', p_hat: 'vp' });
    expect(outside()).toContain(title);
    expect(outside()).toContain('These figures are withheld to protect workers’ privacy.');
  });

  it('keeps vote turnout in the layout when adding meeting turnout', async () => {
    const key = 'ready:meeting-turnout';
    runtime.readyRpc.mockResolvedValue({ data: { state: 'withheld' }, error: null });
    serve(() => answer(false, [], [...OPTIONS, key]));
    await render('president'); await click('Customize your Pulse');
    expect(runtime.readyRpc).not.toHaveBeenCalled();
    await click('Add Meeting turnout to your Pulse'); await settle();
    expect(saves()).toEqual([[...STANDARD, entry(key)]]);
    expect(saves().at(-1)).toContainEqual(entry('fixed:turnout'));
    expect(runtime.readyRpc).toHaveBeenCalledWith('get_pulse_meeting_turnout', { p_chapter_id: 'chapter-a', p_hat: 'president' });
  });
  it('renders the Spanish leadership Pulse editor and undo actions without translating a saved chart title', async () => {
    runtime.app.memberLanguage = 'es';
    runtime.app.previewHat = 'president';
    await render('president');
    await click('Personaliza tu Pulso');
    expect(sheet()).toContain('En tu Pulso');
    expect(sheet()).toContain('Agregar a tu Pulso');
    expect(sheet()).toContain('My built chart');
    expect(host.querySelector('[aria-label="Subir My built chart"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Fijar Membresía de la campaña encima de Esta semana"]')).not.toBeNull();
    await click('Quitar Membresía de la campaña de tu Pulso');
    await settle();
    expect(sheet()).toContain('Quitaste Membresía de la campaña de tu Pulso. Puedes deshacer el cambio durante treinta segundos.');
    await click('Volver a colocar Membresía de la campaña');
    await settle();
    expect(host.querySelector('[aria-label="Quitar Membresía de la campaña de tu Pulso"]')).not.toBeNull();
    expect(saves()).toHaveLength(2);
  });
  it('moves, pins, takes off with undo, adds and goes back to the standard set, one write per change, with focus kept', async () => {
    await render('president'); await click('Customize your Pulse');
    expect(sheet()).toContain('On your Pulse'); expect(sheet()).toContain('Add to your Pulse');
    for (const title of [...Object.values(TITLES), 'My built chart']) expect(sheet()).toContain(title);
    // Option keys the phone draws no card for (the member cards) are not listed.
    expect(sheet()).not.toMatch(/actions|outcomes|poll/i);
    expect(Array.from(host.querySelectorAll('[role=dialog] button')).every((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim().length > 0)).toBe(true);
    expect((host.querySelector('[aria-label="Move Campaign membership up"]') as HTMLButtonElement).disabled).toBe(true);
    await click('Move Can the campaign act? up'); await settle();
    expect(saves()).toEqual([[entry('fixed:meetings'), entry('fixed:membership'), entry('fixed:turnout'), entry('fixed:reach'), entry(`saved:${C1}`), ...EXTRA]]);
    expect(focused()).toBe('Move Can the campaign act? down');
    await click('Pin Campaign membership above This week'); await settle();
    expect(saves().at(-1)).toEqual([entry('fixed:meetings'), entry('fixed:membership', true), entry('fixed:turnout'), entry('fixed:reach'), entry(`saved:${C1}`), ...EXTRA]);
    expect(focused()).toBe('Unpin Campaign membership');
    expect(sheet()).toContain('not on your Pulse right now');
    await click('Close');
    expect(outside().indexOf('Pinned on your Pulse')).toBeLessThan(outside().lastIndexOf('This week'));
    expect(drawn()).toEqual(['membership', 'meetings']);
    expect(outside()).not.toContain(TITLES.turnout); expect(outside()).not.toContain(TITLES.reach);
    expect(outside()).toContain(`Saved catalogue order [${C1}]`);
    await click('Customize your Pulse'); await click('Take Can the campaign act? off your Pulse'); await settle();
    expect(saves().at(-1)).toEqual([entry('fixed:membership', true), entry('fixed:turnout'), entry('fixed:reach'), entry(`saved:${C1}`), ...EXTRA]);
    expect(sheet()).toContain('Can the campaign act? is off your Pulse. Undo is available for thirty seconds.');
    expect(focused()).toBe('Put Can the campaign act? back'); expect(sheet()).toContain('Add');
    await click('Put Can the campaign act? back'); await settle();
    expect(saves().at(-1)).toEqual([entry('fixed:meetings'), entry('fixed:membership', true), entry('fixed:turnout'), entry('fixed:reach'), entry(`saved:${C1}`), ...EXTRA]);
    expect(focused()).toBe('Take Can the campaign act? off your Pulse');
    // Built charts are moved here but stay on: their pin, Home and removal stay on their own card.
    expect(host.querySelector('[aria-label="Take My built chart off your Pulse"]')).toBeNull(); expect(host.querySelector('[aria-label="Add My built chart to your Pulse"]')).toBeNull();
    expect(host.querySelector('[aria-label="Pin My built chart above This week"]')).toBeNull(); expect(sheet()).toContain('Built charts stay on your Pulse.');
    await click('Back to the standard set'); await settle();
    expect(saves().at(-1)).toBeNull(); expect(focused()).toBe('Put your layout back');
    await click('Put your layout back'); await settle();
    expect(saves().at(-1)).toEqual([entry('fixed:meetings'), entry('fixed:membership', true), entry('fixed:turnout'), entry('fixed:reach'), entry(`saved:${C1}`), ...EXTRA]);
    expect(saves()).toHaveLength(6);
    // No copy names a fixed privacy floor.
    expect(sheet()).not.toMatch(/\b(10|25)\b/);
  });
  it('expires Undo after thirty seconds instead of writing', async () => {
    await render('president'); await click('Customize your Pulse'); await click('Take Campaign membership off your Pulse'); await settle();
    const now = Date.now(), clock = vi.spyOn(Date, 'now').mockReturnValue(now + 30_000);
    try { await click('Put Campaign membership back'); await settle(); } finally { clock.mockRestore(); }
    expect(saves()).toHaveLength(1); expect(sheet()).toContain('Undo expired. You can add the chart again.');
    // The removed Undo button does not keep a screen reader: focus goes to the chart's Add.
    expect(focused()).toBe('Add Campaign membership to your Pulse');
  });
  it('withdraws Undo when a fresh read lands, so an old snapshot never overwrites a newer layout', async () => {
    await render('president'); await click('Customize your Pulse'); await click('Take Campaign membership off your Pulse'); await settle();
    expect(host.querySelector('[aria-label="Put Campaign membership back"]')).toBeTruthy();
    serve(() => answer(true, [entry('fixed:turnout', true), entry('fixed:meetings')]));
    await click('Pull to refresh'); await settle(); await click('Customize your Pulse');
    expect(host.querySelector('[aria-label="Put Campaign membership back"]')).toBeNull(); expect(sheet()).not.toContain('Undo is available');
    expect(saves()).toHaveLength(1);
  });
  it('draws a saved layout with skipped cards that the person can no longer see, and counts none of them', async () => {
    serve(() => answer(true, [entry('fixed:reach', true), entry('fixed:turnout'), entry('fixed:meetings'), entry(`saved:${C1}`)]));
    runtime.charts = [{ id: C1, title: 'My built chart', pinned: false, figures: { rows: [] } }];
    await render('president');
    expect(drawn()).toEqual(['meetings']); expect(outside()).not.toContain('Pinned on your Pulse');
    // A built chart is drawn as on Main, with its own withheld note and controls.
    expect(outside()).toContain(`Saved catalogue order [${C1}]`); expect(outside()).not.toMatch(/skipped|not shown|not on your Pulse|\d+ (of your )?(charts|cards)/i);
    await click('Customize your Pulse'); expect(sheet().match(/not on your Pulse right now/g)).toHaveLength(2); await click('Close');
    serve(() => answer(true, [])); runtime.charts = [];
    await click('Pull to refresh'); await settle();
    expect(drawn()).toEqual([]); expect(outside()).toContain('Your Pulse has no charts on it. Open Customize to add some.');
  });
  it('keeps a built chart on a saved layout that does not list it yet, so a chart built later never vanishes', async () => {
    serve(() => answer(true, [entry('fixed:membership')]));
    await render('president');
    expect(drawn()).toEqual(['membership']); expect(outside()).toContain(`Saved catalogue order [${C1}]`);
    await click('Customize your Pulse'); expect(sheet()).toContain('My built chart'); expect(sheet()).toContain('Add to your Pulse');
    await click('Add Can the campaign act? to your Pulse'); await settle();
    expect(saves()).toEqual([[entry('fixed:membership'), entry(`saved:${C1}`), entry('fixed:meetings')]]);
    expect(outside()).toContain(`Saved catalogue order [${C1}]`);
  });
  it('a lost save answer leaves the last saved layout, writes nothing more, and reads again after the deadline', async () => {
    serve(() => answer(true, [entry('fixed:membership', true), entry('fixed:meetings')]), () => new Promise(() => {}));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await render('president'); await settle(); await click('Customize your Pulse');
    await click('Move Can the campaign act? up'); await settle();
    expect(sheet().indexOf(TITLES.meetings)).toBeLessThan(sheet().indexOf(TITLES.membership));
    await click('Unpin Campaign membership'); await settle();
    expect(saves()).toHaveLength(1); expect(calls('get_pulse_layout')).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); }); await settle();
    expect(sheet()).toContain('Your change didn’t save. Your last saved layout is shown.');
    expect(sheet().indexOf(TITLES.membership)).toBeLessThan(sheet().indexOf(TITLES.meetings)); expect(host.querySelector('[role=dialog] [aria-label="Unpin Campaign membership"]')).toBeTruthy();
    expect(saves()).toHaveLength(1); expect(calls('get_pulse_layout')).toHaveLength(2);
  });
  // #14614: a failed save keeps the change with a retry, never over a newer layout.
  const kept = [entry('fixed:membership', true), entry('fixed:meetings')], swapped = [entry('fixed:meetings'), entry('fixed:membership', true), entry(`saved:${C1}`)];
  const again = () => Array.from(host.querySelectorAll('button')).filter((button) => button.textContent === 'Make this change again').length;
  it('offers a change that did not save again, and sends it once more in one press', async () => {
    let fails = 1, stored = kept;
    serve(() => answer(true, stored), (args) => { if (fails-- > 0) return { data: null, error: { code: '57014' }, status: 500 }; stored = args.p_entries as Entry[]; return { data: null, error: null }; });
    await render('president'); await click('Customize your Pulse'); await click('Move Can the campaign act? up'); await settle();
    expect(sheet()).toContain('Your change didn’t save. Your last saved layout is shown.');
    expect(sheet().indexOf(TITLES.membership)).toBeLessThan(sheet().indexOf(TITLES.meetings));
    await click('Make this change again'); await settle();
    expect(saves()).toEqual([swapped, swapped]);
    expect(sheet()).not.toContain('Your change didn’t save.'); expect(again()).toBe(0);
    expect(sheet().indexOf(TITLES.meetings)).toBeLessThan(sheet().indexOf(TITLES.membership));
  });
  it('offers the last of several unsaved changes, on the page as well as in Customize', async () => {
    const first = deferred<{ data: null; error: { code: string }; status: number }>();
    let sent = 0;
    serve(() => answer(true, kept), () => (sent++ ? { data: null, error: null } : first.promise));
    await render('president'); await click('Customize your Pulse');
    await click('Move Can the campaign act? up'); await click('Unpin Campaign membership');
    await act(async () => { first.resolve({ data: null, error: { code: '57014' }, status: 500 }); }); await settle(); await click('Close');
    expect(saves()).toEqual([swapped]); expect(again()).toBe(1);
    await click('Make this change again'); await settle();
    expect(saves()).toEqual([swapped, [entry('fixed:meetings'), entry('fixed:membership'), entry(`saved:${C1}`)]]);
    expect(again()).toBe(0);
  });
  it('does not offer it again when another device changed the layout meanwhile, or when signing in comes first', async () => {
    let stored = kept, status = 500;
    serve(() => answer(true, stored), () => ({ data: null, error: { code: status === 401 ? 'PGRST301' : '57014' }, status }));
    await render('president'); await click('Customize your Pulse');
    stored = [entry('fixed:turnout')];
    await click('Move Can the campaign act? up'); await settle();
    expect(sheet()).toContain('Your change didn’t save.'); expect(again()).toBe(0);
    status = 401;
    await click('Pin Latest vote turnout above This week'); await settle();
    expect(sheet()).toContain('Sign in again to change your Pulse layout.'); expect(again()).toBe(0);
  });
  it('offers a refused change again only without the card that was withdrawn', async () => {
    const left = OPTIONS.filter((key) => key !== 'fixed:poll'), refused = { data: null, error: { code: '42501' }, status: 403 };
    let options = OPTIONS;
    serve(() => answer(false, [], options), (args) => { if ((args.p_entries as Entry[]).every((item) => left.includes(item.key))) return { data: null, error: null }; options = left; return refused; });
    await render('president'); await click('Customize your Pulse'); await click('Pin Campaign membership above This week'); await settle();
    expect(sheet()).toContain('This Pulse layout change was not allowed.'); expect(sheet()).toContain('Make this change again');
    await click('Make this change again'); await settle();
    expect((saves().at(-1) as Entry[]).map((item) => item.key).sort()).toEqual([...left].sort());
    expect(sheet()).not.toContain('was not allowed');
    serve(() => answer(false, [], left), () => refused);
    await click('Unpin Campaign membership'); await settle();
    expect(sheet()).toContain('This Pulse layout change was not allowed.'); expect(again()).toBe(0);
  });
  it('offers a refused change again when the withdrawn card was on the saved layout', async () => {
    let options = OPTIONS;
    const mine = [...kept, entry('fixed:poll')];
    serve(() => answer(true, mine.filter((item) => options.includes(item.key)), options), (args) => {
      if (options !== OPTIONS) return { data: null, error: null };
      options = OPTIONS.filter((key) => key !== 'fixed:poll'); return { data: null, error: { code: '42501' }, status: 403 };
    });
    await render('president'); await click('Customize your Pulse'); await click('Move Can the campaign act? up'); await settle();
    expect(sheet()).toContain('This Pulse layout change was not allowed.');
    await click('Make this change again'); await settle();
    expect(saves().at(-1)).toEqual(swapped);
  });
  it('keeps Undo with a removed card and the standard set when the change is made again', async () => {
    let fails = 1;
    serve(() => answer(true, kept), () => (fails-- > 0 ? { data: null, error: { code: '57014' }, status: 500 } : { data: null, error: null }));
    await render('president'); await click('Customize your Pulse');
    await click('Take Can the campaign act? off your Pulse'); await settle();
    expect(host.querySelector('[aria-label="Put Can the chapter act? back"]')).toBeNull();
    await click('Make this change again'); await settle();
    expect(sheet()).toContain('Can the campaign act? is off your Pulse. Undo is available for thirty seconds.');
    expect(focused()).toBe('Put Can the campaign act? back');
    await click('Put Can the campaign act? back'); await settle();
    expect(saves().at(-1)).toEqual([...kept, entry(`saved:${C1}`)]);
    fails = 1; serve(() => answer(true, [...kept, entry(`saved:${C1}`)]), () => (fails-- > 0 ? { data: null, error: { code: '57014' }, status: 500 } : { data: null, error: null }));
    await click('Back to the standard set'); await settle(); await click('Make this change again'); await settle();
    expect(saves().at(-1)).toBeNull(); expect(focused()).toBe('Put your layout back');
  });
  it('says on the Pulse page what a change made again there did, with its Undo', async () => {
    let fails = 1;
    serve(() => answer(true, kept), () => (fails-- > 0 ? { data: null, error: { code: '57014' }, status: 500 } : { data: null, error: null }));
    await render('president'); await click('Customize your Pulse'); await click('Back to the standard set'); await settle(); await click('Close');
    await click('Make this change again'); await settle();
    expect(outside()).toContain('Your Pulse is back to the standard set. Undo is available for thirty seconds.');
    expect(focused()).toBe('Put your layout back');
    await click('Put your layout back'); await settle();
    expect(saves().at(-1)).toEqual([...kept, entry(`saved:${C1}`)]);
    expect(outside()).not.toContain('Undo is available');
    // The sheet's own controls are gone, so a screen reader goes on at the button above.
    expect(focused()).toBe('Customize your Pulse');
    // A change made in the sheet says it there only.
    await click('Customize your Pulse'); await click('Back to the standard set'); await settle(); await click('Close');
    expect(outside()).not.toContain('Undo is available');
  });
  it('keeps the place in Customize when a change made again on the page is undone there', async () => {
    let fails = 1;
    serve(() => answer(true, kept), () => (fails-- > 0 ? { data: null, error: { code: '57014' }, status: 500 } : { data: null, error: null }));
    await render('president'); await click('Customize your Pulse'); await click('Back to the standard set'); await settle(); await click('Close');
    await click('Make this change again'); await settle();
    await click('Customize your Pulse'); await click('Put your layout back'); await settle();
    // Not the page's own button behind the open sheet.
    expect(focused()).toBe('Back to the standard set');
  });
  it('goes to the words that say an Undo on the Pulse page was too late', async () => {
    let fails = 1;
    serve(() => answer(true, kept), () => (fails-- > 0 ? { data: null, error: { code: '57014' }, status: 500 } : { data: null, error: null }));
    await render('president'); await click('Customize your Pulse'); await click('Back to the standard set'); await settle(); await click('Close');
    await click('Make this change again'); await settle();
    const now = Date.now(), clock = vi.spyOn(Date, 'now').mockReturnValue(now + 30_000);
    try { await click('Put your layout back'); await settle(); } finally { clock.mockRestore(); }
    expect(outside()).toContain('Undo expired. Customize your Pulse again to change it.');
    expect(focused()).toBe('Undo expired. Customize your Pulse again to change it.');
  });
  it('says what a removed card, a shared layout and the standard set changed where the change was made', async () => {
    serve(() => answer(true, [entry('fixed:membership'), entry('fixed:meetings'), entry('fixed:turnout')]));
    await render('president'); await click('Customize your Pulse');
    await click('Take Can the campaign act? off your Pulse'); await settle();
    const at = (text: string) => sheet().indexOf(text);
    expect(at('Can the campaign act? is off your Pulse.')).toBeGreaterThan(at(TITLES.membership));
    expect(at('Can the campaign act? is off your Pulse.')).toBeLessThan(at(TITLES.turnout));
    await click('Take Latest vote turnout off your Pulse'); await settle();
    expect(at('Latest vote turnout is off your Pulse.')).toBeGreaterThan(at(TITLES.membership));
    expect(at('Latest vote turnout is off your Pulse.')).toBeLessThan(at('Add to your Pulse'));
    await click('Back to the standard set'); await settle();
    expect(at('Your Pulse is back to the standard set.')).toBeGreaterThan(at('Add to your Pulse'));
    const now = Date.now(), clock = vi.spyOn(Date, 'now').mockReturnValue(now + 30_000);
    try { await click('Put your layout back'); await settle(); } finally { clock.mockRestore(); }
    expect(at('Undo expired. Customize your Pulse again to change it.')).toBeGreaterThan(at('Add to your Pulse'));
  });
  it('announces that a single timed-out save was not confirmed', async () => {
    serve(() => answer(false), () => new Promise(() => {}));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await render('president'); await settle(); await click('Customize your Pulse');
    await click('Move Campaign membership down'); await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); }); await settle();
    expect(host.querySelector('[role="dialog"] [role="alert"]')?.textContent)
      .toBe('We couldn’t confirm your Pulse layout change. Your last saved layout is shown.');
    expect(sheet()).not.toContain('Your change didn’t save.');
    expect(saves()).toHaveLength(1);
    expect(calls('get_pulse_layout')).toHaveLength(2);
  });
  it('clears the unconfirmed save notice when a fresh read shows the requested layout', async () => {
    const saving = deferred<{ data: null; error: { code: string }; status: number }>();
    serve(() => answer(false), () => saving.promise);
    await render('president'); await click('Customize your Pulse');
    await click('Move Campaign membership down'); await settle();
    serve(() => answer(true, MOVED), () => saving.promise);
    await act(async () => { saving.resolve({ data: null, error: { code: '' }, status: 0 }); }); await settle();
    expect(saves()).toHaveLength(1);
    expect(calls('get_pulse_layout')).toHaveLength(2);
    expect(sheet()).not.toContain('We couldn’t confirm your Pulse layout change.');
    expect(sheet()).not.toContain('Your change didn’t save.');
    expect(sheet().indexOf(TITLES.meetings)).toBeLessThan(sheet().indexOf(TITLES.membership));
    serve(() => answer(false));
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } };
    await render('president'); await settle();
    expect(outside()).not.toContain('We couldn’t confirm your Pulse layout change.');
    expect(saves()).toHaveLength(1);
  });
  it.each<['en' | 'es', number, string, string]>([
    ['es', 0, '', 'No pudimos confirmar el cambio en la configuración de tu Pulso. Se muestra la última configuración guardada.'],
    ['en', 503, 'UPSTR', 'We couldn’t confirm your Pulse layout change. Your last saved layout is shown.'],
    ['en', 403, '42501', 'This Pulse layout change was not allowed. Your last saved layout is shown.'],
    ['es', 403, '42501', 'No se permitió guardar este cambio en tu Pulso. Se muestra la última configuración guardada.'],
    ['en', 401, 'PGRST301', 'Sign in again to change your Pulse layout. Your last saved layout is shown.'],
    ['es', 401, 'PGRST301', 'Vuelve a iniciar sesión para cambiar la configuración de tu Pulso. Se muestra la última configuración guardada.'],
  ])('carries the specific %s save failure through remount (%d, %s)', async (language, status, code, expected) => {
    const saving = deferred<{ data: null; error: { code: string }; status: number }>();
    serve(() => answer(false), () => saving.promise);
    await render('president'); await click('Customize your Pulse');
    await click('Move Campaign membership down'); await settle();
    runtime.app.memberLanguage = language;
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } };
    await render('president'); await settle();
    await act(async () => { saving.resolve({ data: null, error: { code }, status }); }); await settle();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(expected);
    expect(saves()).toHaveLength(1);
  });
  it('a layout read that is refused or never answers leaves the standard Pulse usable with a retry', async () => {
    serve(() => ({ data: null, error: { code: '42501', message: 'layout unavailable' } }));
    await render('president');
    expect(outside()).toContain('Your Pulse layout didn’t load. The standard Pulse is shown.'); expect(outside()).not.toContain('layout unavailable');
    expect(outside()).not.toContain('Customize your Pulse'); expect(drawn()).toEqual(['membership', 'meetings', 'turnout', 'reach']);
    serve(() => answer(true, [entry('fixed:meetings', true)])); await click('Retry your Pulse layout'); await settle();
    expect(drawn()).toEqual(['meetings']); expect(outside()).toContain('Customize your Pulse');
    // The last saved layout stays when a later read runs out of time.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); serve(() => new Promise(() => {}));
    await click('Pull to refresh'); await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); }); await settle();
    expect(outside()).toContain('Your Pulse layout didn’t load. Your last saved layout is shown.'); expect(drawn()).toEqual(['meetings']);
  });
  it('undo racing a save, and a resume during a save, send each layout once and read after the write', async () => {
    const first = deferred<{ data: null; error: null }>();
    serve(() => answer(false), (args) => saves().length === 1 ? first.promise : { data: null, error: null, args });
    await render('president'); await click('Customize your Pulse');
    await click('Take Your published notice reach off your Pulse'); await click('Put Your published notice reach back'); await settle();
    expect(saves()).toHaveLength(1);
    await act(async () => { first.resolve({ data: null, error: null }); }); await settle();
    // Undo from the standard set restores the standard set, not a customized copy of it.
    expect(saves()).toEqual([STANDARD.filter((item) => item.key !== 'fixed:reach'), null]);
    expect(sheet().indexOf(TITLES.turnout)).toBeLessThan(sheet().indexOf(TITLES.reach));
    const held = deferred<{ data: null; error: null }>();
    serve(() => answer(true, STANDARD), () => held.promise);
    await click('Move Campaign membership down'); await settle(); const reads = calls('get_pulse_layout').length;
    await background(); expect(host.querySelector('[role=dialog]')).toBeNull(); await resume(); await settle();
    expect(calls('get_pulse_layout')).toHaveLength(reads);
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(calls('get_pulse_layout')).toHaveLength(reads + 1); expect(saves()).toHaveLength(3);
  });
  it('never shows or saves one account’s or campaign’s layout for another, and a changed role reads again', async () => {
    const held = deferred<{ data: null; error: null }>();
    serve(() => answer(true, [entry('fixed:membership', true), entry('fixed:meetings')]), () => held.promise);
    await render('president'); expect(outside()).toContain('Pinned on your Pulse');
    await click('Customize your Pulse'); await click('Move Can the campaign act? up'); await click('Unpin Campaign membership'); await settle();
    const nextRead = deferred<unknown>();
    serve(() => nextRead.promise, () => ({ data: null, error: null }));
    runtime.app.dashboard = { member: { chapterID: 'chapter-b' } }; await render('president'); await settle();
    expect(outside()).not.toContain('Pinned on your Pulse'); expect(host.querySelector('[role=dialog]')).toBeNull();
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(calls('get_pulse_layout').at(-1)).toEqual({ p_chapter_id: 'chapter-b', p_hat: 'president' });
    await act(async () => { nextRead.resolve(answer(false)); }); await settle();
    expect(outside()).not.toContain('Pinned on your Pulse'); expect(calls('save_pulse_layout').every((args) => args.p_chapter_id === 'chapter-a')).toBe(true); expect(saves()).toHaveLength(1);
    runtime.app.session = { access_token: 'other', user: { id: 'person-b' } }; runtime.app.organizationID = 'org-b'; await render('president'); await settle();
    expect(runtime.layoutClients.at(-1)).toBe(runtime.app.session);
    await render('vp'); await settle(); expect(calls('get_pulse_layout').at(-1)).toEqual({ p_chapter_id: 'chapter-b', p_hat: 'vp' });
  });
  it('withdraws Undo and every Customize control while a fresh read is out, so nothing pressed then can overwrite it', async () => {
    await render('president'); await click('Customize your Pulse'); await click('Take Campaign membership off your Pulse'); await settle(); await click('Close');
    const fresh = deferred<unknown>(); serve(() => fresh.promise);
    await click('Pull to refresh'); await settle(); await click('Customize your Pulse');
    expect(sheet()).toContain('Checking your Pulse layout…');
    for (const name of ['Put Campaign membership back', 'Move Can the campaign act? up', 'Pin Can the campaign act? above This week', 'Take Can the campaign act? off your Pulse', 'Back to the standard set']) {
      expect(Array.from(host.querySelectorAll('[role=dialog] button')).some((button) => button.getAttribute('aria-label') === name || button.textContent === name), name).toBe(false);
    }
    await act(async () => { fresh.resolve(answer(true, [entry('fixed:turnout', true)])); }); await settle();
    expect(sheet()).not.toContain('Checking your Pulse layout…'); expect(host.querySelector('[aria-label="Unpin Latest vote turnout"]')).toBeTruthy();
    expect(host.querySelector('[aria-label="Put Campaign membership back"]')).toBeNull(); expect(saves()).toHaveLength(1);
    await click('Add Can the campaign act? to your Pulse'); await settle();
    // The next change builds on the layout just read, not on the old snapshot.
    expect(saves()).toHaveLength(2); expect(saves().at(-1)).toEqual([entry('fixed:turnout', true), entry(`saved:${C1}`), entry('fixed:meetings')]);
  });
  it('reads the layout again when built charts are added or removed, and holds edits until it lands', async () => {
    serve(() => answer(true, [entry('fixed:membership'), entry(`saved:${C1}`)]));
    await render('president'); expect(calls('get_pulse_layout')).toHaveLength(1);
    const after = deferred<unknown>(); serve(() => after.promise);
    runtime.charts = []; await render('president'); await settle();
    expect(calls('get_pulse_layout')).toHaveLength(2);
    await click('Customize your Pulse'); expect(sheet()).toContain('Checking your Pulse layout…'); expect(host.querySelector('[aria-label="Pin Campaign membership above This week"]')).toBeNull();
    await act(async () => { after.resolve(answer(true, [entry('fixed:membership')], OPTIONS.filter((key) => key !== `saved:${C1}`))); }); await settle();
    await click('Pin Campaign membership above This week'); await settle();
    expect(saves()).toEqual([[entry('fixed:membership', true)]]);
    await click('Close');
    const C2 = '22222222-2222-4222-8222-222222222222';
    serve(() => answer(true, [entry('fixed:membership', true)], [...OPTIONS.filter((key) => key !== `saved:${C1}`), `saved:${C2}`]));
    runtime.charts = [{ id: C2, title: 'My second chart', pinned: false, figures: { rows: [{ label: '2026-11', value: 30 }] } }]; await render('president'); await settle();
    expect(calls('get_pulse_layout')).toHaveLength(3);
    await click('Customize your Pulse'); expect(host.querySelector('[aria-label="Move My second chart up"]')).toBeTruthy();
  });
  it('withdraws Customize through the real chart-list reload, then reads again before a smaller set can be edited', async () => {
    serve(() => answer(true, [entry('fixed:membership'), entry(`saved:${C1}`)]));
    await render('president'); await click('Customize your Pulse'); expect(host.querySelector('[aria-label="Pin Campaign membership above This week"]')).toBeTruthy();
    // The saved-chart list reloads after a removal: for a while it is not known.
    runtime.charts = null; runtime.chartStatus = 'pending'; await render('president'); await settle();
    // Pending: bounded by the list's read deadline, and the line names no control.
    expect(sheet()).toContain('Checking your built charts…'); expect(sheet()).not.toContain('Retry'); expect(host.querySelector('[aria-label="Pin Campaign membership above This week"]')).toBeNull();
    expect(saves()).toEqual([]); expect(calls('get_pulse_layout')).toHaveLength(1);
    const after = deferred<unknown>(); serve(() => after.promise);
    runtime.charts = []; runtime.chartStatus = 'known'; await render('president'); await settle();
    expect(calls('get_pulse_layout')).toHaveLength(2); expect(host.querySelector('[aria-label="Pin Campaign membership above This week"]')).toBeNull();
    await act(async () => { after.resolve(answer(true, [entry('fixed:membership')], OPTIONS.filter((key) => key !== `saved:${C1}`))); }); await settle();
    await click('Pin Campaign membership above This week'); await settle();
    expect(saves()).toEqual([[entry('fixed:membership', true)]]);
  });
  it('withdraws Customize through the reload before a larger set, then gives the new chart its controls', async () => {
    const C2 = '22222222-2222-4222-8222-222222222222';
    serve(() => answer(true, [entry('fixed:membership'), entry(`saved:${C1}`)]));
    await render('president'); await click('Customize your Pulse');
    runtime.charts = null; runtime.chartStatus = 'pending'; await render('president'); await settle();
    expect(host.querySelector('[aria-label="Move Campaign membership down"]')).toBeNull(); expect(calls('get_pulse_layout')).toHaveLength(1);
    serve(() => answer(true, [entry('fixed:membership'), entry(`saved:${C1}`)], [...OPTIONS, `saved:${C2}`]));
    runtime.chartStatus = 'known'; runtime.charts = [{ id: C1, title: 'My built chart', pinned: false, figures: { rows: [{ label: '2026-11', value: 30 }] } }, { id: C2, title: 'My second chart', pinned: false, figures: { rows: [{ label: '2026-11', value: 30 }] } }];
    await render('president'); await settle();
    expect(calls('get_pulse_layout')).toHaveLength(2); expect(host.querySelector('[aria-label="Move My second chart up"]')).toBeTruthy();
    await click('Pin Campaign membership above This week'); await settle();
    expect(saves()).toEqual([[entry('fixed:membership', true), entry(`saved:${C1}`), entry(`saved:${C2}`)]]);
  });
  it('after a failed list read names the Retry that is on screen, and is editable again once Retry answers (#9394)', async () => {
    serve(() => answer(true, [entry('fixed:membership'), entry(`saved:${C1}`)]));
    await render('president');
    runtime.charts = null; runtime.chartStatus = 'failed'; await render('president'); await click('Pull to refresh'); await settle(); await click('Customize your Pulse');
    expect(sheet()).toContain('Your built charts didn’t load. Close this and choose Retry saved charts.');
    expect(Array.from(host.querySelectorAll('[role=dialog] button')).map((button) => button.textContent)).toEqual(['Close']);
    expect(saves()).toEqual([]);
    // Retry saved charts answers with the same set: the layout is read again, then Customize returns.
    const reads = calls('get_pulse_layout').length;
    runtime.chartStatus = 'known'; runtime.charts = [{ id: C1, title: 'My built chart', pinned: false, figures: { rows: [{ label: '2026-11', value: 30 }] } }];
    await render('president'); await settle();
    expect(calls('get_pulse_layout')).toHaveLength(reads + 1);
    await click('Pin Campaign membership above This week'); await settle();
    expect(saves()).toEqual([[entry('fixed:membership', true), entry(`saved:${C1}`)]]);
  });
  it('a write already sent that lands during the pause is never called unsaved, and the line clears when the read shows it (probe A)', async () => {
    const sent = deferred<{ data: null; error: null }>();
    serve(() => answer(true, [entry('fixed:membership'), entry(`saved:${C1}`)]), () => sent.promise);
    await render('president'); await click('Customize your Pulse');
    await click('Pin Campaign membership above This week'); await settle();
    runtime.charts = null; runtime.chartStatus = 'pending'; await render('president'); await settle();
    expect(sheet()).toContain('Your built charts were being checked, so your last change may not have saved. Your saved layout is shown.'); expect(sheet()).not.toContain('Your change didn’t save');
    await act(async () => { sent.resolve({ data: null, error: null }); }); await settle();
    // Refresh saved charts brings back the same set; the owed read shows the pin saved.
    serve(() => answer(true, [entry('fixed:membership', true), entry(`saved:${C1}`)]));
    runtime.chartStatus = 'known'; runtime.charts = [{ id: C1, title: 'My built chart', pinned: false, figures: { rows: [{ label: '2026-11', value: 30 }] } }];
    await render('president'); await settle();
    expect(host.querySelector('[aria-label="Unpin Campaign membership"]')).toBeTruthy();
    expect(sheet()).not.toContain('may not have saved'); expect(sheet()).not.toContain('didn’t save');
  });
  it('shows no Checking line beside a failed owed read (#9394 read P3)', async () => {
    serve(() => answer(true, [entry('fixed:membership'), entry(`saved:${C1}`)]));
    await render('president'); await click('Customize your Pulse');
    runtime.charts = null; runtime.chartStatus = 'pending'; await render('president'); await settle();
    serve(() => ({ data: null, error: { code: '57014' } }));
    runtime.chartStatus = 'known'; runtime.charts = [{ id: C1, title: 'My built chart', pinned: false, figures: { rows: [{ label: '2026-11', value: 30 }] } }];
    await render('president'); await settle();
    expect(sheet()).toContain('Your Pulse layout didn’t load.'); expect(sheet()).not.toContain('Checking your Pulse layout…');
    serve(() => answer(true, [entry('fixed:membership'), entry(`saved:${C1}`)])); await click('Retry your Pulse layout'); await settle();
    expect(host.querySelector('[aria-label="Pin Campaign membership above This week"]')).toBeTruthy();
  });
  it('drops a write still queued when the chart list goes unknown, withdraws the draft and Undo with a line that is true either way, and reads before editing (#9394)', async () => {
    const sent = deferred<{ data: null; error: null }>();
    serve(() => answer(true, [entry('fixed:membership'), entry(`saved:${C1}`)]), () => sent.promise);
    await render('president'); await click('Customize your Pulse');
    await click('Pin Campaign membership above This week'); await settle();
    await click('Take Campaign membership off your Pulse'); await settle();
    expect(saves()).toHaveLength(1); expect(host.querySelector('[aria-label="Put Campaign membership back"]')).toBeTruthy();
    runtime.charts = null; runtime.chartStatus = 'pending'; await render('president'); await settle();
    // The pause cannot know whether the write already out will land, so its line says only what is true.
    expect(sheet()).toContain('Your built charts were being checked, so your last change may not have saved. Your saved layout is shown.'); expect(sheet()).not.toContain('Your change didn’t save'); expect(host.querySelector('[aria-label="Put Campaign membership back"]')).toBeNull();
    await act(async () => { sent.resolve({ data: null, error: null }); }); await settle();
    // The queued take-off was dropped, never sent behind the write already out.
    expect(saves()).toHaveLength(1);
    serve(() => answer(true, [entry('fixed:membership', true), entry(`saved:${C1}`)]), () => ({ data: null, error: null }));
    const reads = calls('get_pulse_layout').length;
    runtime.chartStatus = 'known'; runtime.charts = [{ id: C1, title: 'My built chart', pinned: false, figures: { rows: [{ label: '2026-11', value: 30 }] } }];
    await render('president'); await settle();
    expect(calls('get_pulse_layout')).toHaveLength(reads + 1); expect(host.querySelector('[aria-label="Unpin Campaign membership"]')).toBeTruthy();
  });
  it('a first change before weekly history loads keeps the history card on (cards)', async () => {
    const weekly = deferred<unknown>(); runtime.history.mockReturnValue(weekly.promise);
    await render('president'); await click('Customize your Pulse'); await click('Take Latest vote turnout off your Pulse'); await settle();
    expect(saves().at(-1)).toContainEqual(entry('fixed:history-chapter-meeting_checkins'));
    await act(async () => { weekly.resolve({ canLoadOlder: false, cards: [{ id: 'history-chapter-meeting_checkins', title: 'Meeting check-ins by week', category: 'meetings', period: 'Since the week of Nov 2 · ET', countedFrom: 'stored weeks.', notCounted: 'Drafts excluded.', rows: [{ label: 'Nov 2', value: 27 }] }] }); }); await settle();
    await click('Close'); expect(outside()).toContain('Meeting check-ins by week');
  });
  it('Take off then Undo from the standard set restores the standard set', async () => {
    await render('president'); await click('Customize your Pulse'); await click('Take Campaign membership off your Pulse'); await settle();
    expect(drawn()).toEqual(['meetings']);
    await click('Put Campaign membership back'); await settle();
    expect(saves()).toEqual([STANDARD.filter((item) => item.key !== 'fixed:membership'), null]);
    expect(drawn()).toEqual(['membership', 'meetings', 'turnout', 'reach']); expect(focused()).toBe('Take Campaign membership off your Pulse');
  });
  it('reads no layout and offers no Customize for a chapterless Advisor or a restricted session', async () => {
    runtime.load.mockResolvedValue(result()); runtime.app.dashboard = { member: { chapterID: null } } as never; await render('advisor');
    expect(runtime.layoutRpc).not.toHaveBeenCalled(); expect(outside()).not.toContain('Customize your Pulse'); expect(outside()).not.toContain('Pulse layout');
    runtime.app.dashboard = { member: { chapterID: 'chapter-a' } }; runtime.app.sessionRestricted = true; await render('advisor');
    expect(runtime.layoutRpc).not.toHaveBeenCalled();
  });
});

// A Customize change that a fresh read,
// a pause or a remount withdraws before the session sends it, or whose write
// fails while it is withdrawn, never ends without a line. The line is the
// existing didn't-save line: the queued write is never sent, and a write that
// failed is the existing failed-save case. The built-charts line is kept for
// the chart-list pause, where it is the true one.
const NOT_SAVED = 'Your change didn’t save. Your last saved layout is shown.';
const MOVED = [entry('fixed:meetings'), entry('fixed:membership'), ...STANDARD.slice(2)];
describe.each<'ios' | 'android'>(['ios', 'android'])('native Pulse Customize: a withdrawn change is never dropped without a line (ledger 660) on %s', (os) => {
  beforeEach(() => { runtime.os = os; runtime.load.mockResolvedValue(president()); runtime.charts = [{ id: C1, title: 'My built chart', pinned: false, figures: { rows: [{ label: '2026-11', value: 30 }] } }]; });
  // A move is out, a pin is queued behind it; the person then does something that withdraws the pin.
  async function moveOutPinQueued() {
    const held = deferred<{ data: null; error: unknown }>();
    serve(() => answer(false), () => held.promise);
    await render('president'); await click('Customize your Pulse');
    await click('Move Campaign membership down'); await settle();
    await click('Pin Campaign membership above This week'); await settle();
    expect(saves()).toHaveLength(1);
    return held;
  }
  it('Refresh with the chart set unchanged: the queued pin is never sent, and the line says it didn’t save', async () => {
    const held = await moveOutPinQueued();
    serve(() => answer(true, MOVED), () => held.promise);
    await click('Pull to refresh'); await settle();
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(saves()).toEqual([MOVED]); expect(calls('get_pulse_layout')).toHaveLength(2);
    expect(outside()).toContain(NOT_SAVED); expect(outside()).not.toContain('may not have saved');
    await click('Customize your Pulse');
    expect(sheet()).toContain(NOT_SAVED); expect(sheet().indexOf(TITLES.meetings)).toBeLessThan(sheet().indexOf(TITLES.membership));
    // The pin is not on, and pressing it again clears the line as any new change does.
    await click('Pin Campaign membership above This week'); await settle();
    expect(saves()).toHaveLength(2); expect(sheet()).not.toContain(NOT_SAVED);
  });
  it('a write already out that fails while a fresh read waits behind it gets the line; one that lands gets none', async () => {
    const failing = deferred<{ data: null; error: unknown }>();
    serve(() => answer(false), () => failing.promise);
    await render('president'); await click('Customize your Pulse'); await click('Move Campaign membership down'); await settle();
    await click('Pull to refresh'); await settle();
    await act(async () => { failing.resolve({ data: null, error: { code: '57014' } }); }); await settle();
    expect(outside()).toContain(NOT_SAVED); expect(calls('get_pulse_layout')).toHaveLength(2);
    const landing = deferred<{ data: null; error: unknown }>();
    serve(() => answer(false), () => landing.promise);
    await click('Customize your Pulse'); await click('Move Campaign membership down'); await settle();
    serve(() => answer(true, MOVED), () => landing.promise);
    await click('Pull to refresh'); await settle();
    await act(async () => { landing.resolve({ data: null, error: null }); }); await settle();
    expect(outside()).not.toContain('didn’t save'); expect(outside()).not.toContain('may not have saved');
  });
  it('going to the background drops the queued pin and the line is there on return', async () => {
    const held = await moveOutPinQueued();
    serve(() => answer(true, MOVED), () => held.promise);
    await background(); await resume();
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(saves()).toEqual([MOVED]); expect(outside()).toContain(NOT_SAVED);
  });
  it('a token refresh remounts the screen: the queued pin is never sent and the new screen says so', async () => {
    const held = await moveOutPinQueued();
    serve(() => answer(true, MOVED), () => held.promise);
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } }; await render('president'); await settle();
    expect(host.querySelector('[role=dialog]')).toBeNull();
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(saves()).toEqual([MOVED]); expect(outside()).toContain(NOT_SAVED);
    // Another person signing in on this phone never sees it, and it is gone after.
    runtime.app.session = { access_token: 'other', user: { id: 'person-b' } }; await render('president'); await settle();
    expect(outside()).not.toContain('didn’t save');
    runtime.app.session = { access_token: 'again', user: { id: 'person-a' } }; await render('president'); await settle();
    expect(outside()).not.toContain('didn’t save');
  });
  it('a hat or campaign change shows the line on that same layout when the person is back on it, never on another', async () => {
    const held = await moveOutPinQueued();
    serve(() => answer(false), () => held.promise);
    await render('vp'); await settle();
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(outside()).not.toContain('didn’t save');
    runtime.app.dashboard = { member: { chapterID: 'chapter-b' } }; await render('president'); await settle();
    expect(outside()).not.toContain('didn’t save');
    runtime.app.dashboard = { member: { chapterID: 'chapter-a' } }; await render('president'); await settle();
    expect(outside()).toContain(NOT_SAVED); expect(saves()).toEqual([MOVED]);
  });
  it('a line shown on a screen that then remounts before the person returns is carried, and stays while the read shows the change did not land', async () => {
    const held = await moveOutPinQueued();
    // A tab switch: the chart list reloads while the move is out, so the existing line is shown on a screen the person has left.
    runtime.charts = null; runtime.chartStatus = 'pending'; await render('president'); await settle();
    expect(outside()).toContain('may not have saved');
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    serve(() => answer(true, MOVED));
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } }; await render('president'); await settle();
    expect(outside()).toContain('may not have saved');
    runtime.chartStatus = 'known'; runtime.charts = [{ id: C1, title: 'My built chart', pinned: false, figures: { rows: [{ label: '2026-11', value: 30 }] } }];
    await render('president'); await settle();
    // The owed read shows the move, not the pin, so the line stays.
    expect(outside()).toContain('may not have saved'); expect(saves()).toEqual([MOVED]);
  });
  it('a move that runs out of time during Refresh but that the server kept gets no didn’t-save line once the read shows it (R-660 P2-a)', async () => {
    serve(() => answer(false), () => new Promise(() => {}));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await render('president'); await settle(); await click('Customize your Pulse');
    await click('Move Campaign membership down'); await settle();
    serve(() => answer(true, MOVED), () => new Promise(() => {}));
    await click('Pull to refresh'); await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); }); await settle();
    expect(calls('get_pulse_layout')).toHaveLength(2); expect(saves()).toEqual([MOVED]);
    expect(outside()).not.toContain('didn’t save');
    await click('Customize your Pulse'); expect(sheet().indexOf(TITLES.meetings)).toBeLessThan(sheet().indexOf(TITLES.membership));
  });
  it('a line an old session leaves after a token refresh is dropped when the new screen already saved a newer change (R-660 P2-b)', async () => {
    const held = await moveOutPinQueued();
    serve(() => answer(false));
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } }; await render('president'); await settle();
    await click('Customize your Pulse'); await click('Pin Can the campaign act? above This week'); await settle();
    expect(saves()).toHaveLength(2);
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(outside()).not.toContain('didn’t save'); expect(sheet()).not.toContain('didn’t save');
  });
  it('a carried line is shown on the next screen only, not on every later remount (R-660)', async () => {
    const held = await moveOutPinQueued();
    serve(() => answer(true, MOVED), () => held.promise);
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } }; await render('president'); await settle();
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(outside()).toContain(NOT_SAVED);
    runtime.app.session = { access_token: 'refreshed-again', user: { id: 'person-a' } }; await render('president'); await settle();
    expect(outside()).not.toContain('didn’t save');
  });
  it('a failure an old screen owes after a token refresh is dropped when the new screen’s read already showed that layout saved (#9402)', async () => {
    serve(() => answer(false), () => new Promise(() => {}));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await render('president'); await settle(); await click('Customize your Pulse');
    // The server keeps the move, but its answer never comes.
    await click('Move Campaign membership down'); await settle();
    serve(() => answer(true, MOVED));
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } }; await render('president'); await settle();
    await click('Customize your Pulse'); expect(sheet().indexOf(TITLES.meetings)).toBeLessThan(sheet().indexOf(TITLES.membership)); await click('Close');
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); }); await settle();
    expect(saves()).toEqual([MOVED]); expect(outside()).not.toContain('didn’t save');
  });
  it('one pin the chart-list pause names keeps that one line when a token refresh remounts before the write ahead of it settles (#9402)', async () => {
    const held = await moveOutPinQueued();
    runtime.charts = null; runtime.chartStatus = 'pending'; await render('president'); await settle();
    expect(outside()).toContain('may not have saved');
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } }; await render('president'); await settle();
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(saves()).toEqual([MOVED]); expect(outside()).toContain('may not have saved'); expect(outside()).not.toContain('didn’t save');
  });
  it('a carried line that a screen could not draw (its figures did not load) is carried again to the next screen (#9402)', async () => {
    const held = await moveOutPinQueued();
    serve(() => answer(true, MOVED), () => held.promise);
    runtime.load.mockRejectedValue(new Error('figures unavailable'));
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } }; await render('president'); await settle();
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(outside()).toContain('Leadership Pulse could not load'); expect(outside()).not.toContain('didn’t save');
    runtime.load.mockResolvedValue(president());
    runtime.app.session = { access_token: 'refreshed-again', user: { id: 'person-a' } }; await render('president'); await settle();
    expect(outside()).toContain(NOT_SAVED);
  });
  // Queued edits that coalesce
  // share one refusal, but an unmounted screen owes one line, for its latest edit.
  it('pin then unpin queued behind a move, then a token refresh: no false didn’t-save over the moved layout the server holds (ledger 666)', async () => {
    const held = await moveOutPinQueued();
    await click('Unpin Campaign membership'); await settle();
    serve(() => answer(true, MOVED));
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } }; await render('president'); await settle();
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(saves()).toEqual([MOVED]); expect(outside()).not.toContain('didn’t save');
  });
  it('three edits, the last two queued, whose latest equals what the first saved: no false line after a token refresh (ledger 666)', async () => {
    const held = deferred<{ data: null; error: unknown }>();
    const PINNED = [entry('fixed:membership', true), ...STANDARD.slice(1)];
    serve(() => answer(false), () => held.promise);
    await render('president'); await click('Customize your Pulse');
    await click('Pin Campaign membership above This week'); await settle();
    await click('Unpin Campaign membership'); await settle();
    await click('Pin Campaign membership above This week'); await settle();
    expect(saves()).toEqual([PINNED]);
    serve(() => answer(true, PINNED));
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } }; await render('president'); await settle();
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(outside()).not.toContain('didn’t save');
  });
  it('a lost latest edit after several queued ones is still told, once (ledger 666)', async () => {
    const held = await moveOutPinQueued();
    await click('Unpin Campaign membership'); await settle();
    await click('Pin Can the campaign act? above This week'); await settle();
    serve(() => answer(true, MOVED));
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } }; await render('president'); await settle();
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(saves()).toEqual([MOVED]); expect(outside().split(NOT_SAVED)).toHaveLength(2);
  });
  it('move held, pin and Back to the standard set queued, token refresh, the new screen reads the standard layout, then the old move commits: the line shows (#9405)', async () => {
    const held = await moveOutPinQueued();
    await click('Back to the standard set'); await settle();
    serve(() => answer(false));
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } }; await render('president'); await settle();
    expect(outside()).not.toContain('didn’t save');
    // The old move commits after the new screen's read: the server now holds it.
    serve(() => answer(true, MOVED));
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(saves()).toEqual([MOVED]); expect(outside().split(NOT_SAVED)).toHaveLength(2);
  });
  it('a carried may-not-have-saved line is not cleared by a read from before the old screen’s write settled (#9405, class)', async () => {
    const held = deferred<{ data: null; error: unknown }>();
    serve(() => answer(true, STANDARD), () => held.promise);
    await render('president'); await click('Customize your Pulse');
    await click('Move Campaign membership down'); await settle();
    await click('Move Campaign membership up'); await settle();
    runtime.charts = null; runtime.chartStatus = 'pending'; await render('president'); await settle();
    expect(outside()).toContain('may not have saved');
    runtime.app.session = { access_token: 'refreshed', user: { id: 'person-a' } }; await render('president'); await settle();
    // This read predates the old move, so it cannot say the person's last layout is saved.
    expect(outside()).toContain('may not have saved');
    serve(() => answer(true, MOVED));
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(saves()).toEqual([MOVED]); expect(outside()).toContain('may not have saved');
  });
  // R-9405S Q1 and its variant: two old screens with writes out. A carried
  // line is decided only once every old screen of this layout has settled.
  function writesInOrder() {
    const writes = [deferred<{ data: null; error: unknown }>(), deferred<{ data: null; error: unknown }>(), deferred<{ data: null; error: unknown }>()];
    const state = { server: answer(false) as unknown, sent: 0 };
    runtime.layoutRpc.mockImplementation((name: string) => name === 'get_pulse_layout' ? Promise.resolve(state.server) : writes[state.sent++]!.promise);
    return { writes, state };
  }
  it('two old screens with writes out: the first one settling does not clear a carried line the second still owes (R-9405S Q1)', async () => {
    const { writes, state } = writesInOrder();
    await render('president'); await click('Customize your Pulse'); await click('Move Campaign membership down'); await settle();
    runtime.app.session = { access_token: 's2', user: { id: 'person-a' } }; await render('president'); await settle();
    await click('Customize your Pulse');
    await click('Pin Can the campaign act? above This week'); await settle();
    await click('Unpin Can the campaign act?'); await settle();
    await click('Move Campaign membership down'); await settle();
    runtime.charts = null; runtime.chartStatus = 'pending'; await render('president'); await settle();
    expect(outside()).toContain('may not have saved');
    runtime.app.session = { access_token: 's3', user: { id: 'person-a' } }; await render('president'); await settle();
    state.server = answer(true, MOVED); await act(async () => { writes[0]!.resolve({ data: null, error: null }); }); await settle();
    expect(outside()).toContain('may not have saved');
    state.server = answer(true, [STANDARD[0]!, entry('fixed:meetings', true), ...STANDARD.slice(2)]);
    await act(async () => { writes[1]!.resolve({ data: null, error: null }); }); await settle();
    expect(saves()).toHaveLength(2); expect(outside()).toContain('may not have saved');
  });
  it('an older screen’s write with no line still holds the decision of a line a middle screen owes (R-9405S variant)', async () => {
    const { writes, state } = writesInOrder();
    state.server = answer(true, STANDARD);
    await render('president'); await click('Customize your Pulse'); await click('Move Campaign membership down'); await settle();
    runtime.app.session = { access_token: 's1', user: { id: 'person-a' } }; await render('president'); await settle();
    await click('Customize your Pulse');
    await click('Pin Campaign membership above This week'); await settle();
    await click('Unpin Campaign membership'); await settle();
    runtime.app.session = { access_token: 's2', user: { id: 'person-a' } }; await render('president'); await settle();
    // The middle screen's pin fails, so its unpin is refused: it owes a line for the standard set, which the server still holds.
    await act(async () => { writes[1]!.resolve({ data: null, error: { code: '57014' } }); }); await settle();
    expect(outside()).not.toContain('didn’t save');
    // The oldest screen's move then lands, so the person's last choice is not what the server holds.
    state.server = answer(true, MOVED); await act(async () => { writes[0]!.resolve({ data: null, error: null }); }); await settle();
    expect(saves()).toHaveLength(2); expect(outside().split(NOT_SAVED)).toHaveLength(2);
  });
  // #9409: lines owed by several old screens are ordered by edit, not by arrival.
  const refreshAs = async (token: string) => { runtime.app.session = { access_token: token, user: { id: 'person-a' } }; await render('president'); await settle(); };
  async function oldScreensAB() {
    const order = writesInOrder();
    await render('president'); await click('Customize your Pulse');
    await click('Move Campaign membership down'); await settle();
    await click('Pin Campaign membership above This week'); await settle();
    await click('Unpin Campaign membership'); await settle();
    await refreshAs('b'); await click('Customize your Pulse');
    await click('Pin Campaign membership above This week'); await settle();
    await click('Unpin Campaign membership'); await settle();
    return order;
  }
  it('three screens: the oldest screen’s refusal arriving last never replaces the line owed for the newest choice (#9409)', async () => {
    const { writes, state } = await oldScreensAB();
    await refreshAs('c');
    await act(async () => { writes[1]!.resolve({ data: null, error: { code: '57014' } }); }); await settle();
    state.server = answer(true, MOVED); await act(async () => { writes[0]!.resolve({ data: null, error: null }); }); await settle();
    expect(saves()).toHaveLength(2); expect(outside().split(NOT_SAVED)).toHaveLength(2);
  });
  it('three screens, the two refusals in the other order: the line owed for the newest choice still shows once (#9409)', async () => {
    const { writes, state } = await oldScreensAB();
    await refreshAs('c');
    state.server = answer(true, MOVED); await act(async () => { writes[0]!.resolve({ data: null, error: null }); }); await settle();
    expect(outside()).not.toContain('didn’t save');
    await act(async () => { writes[1]!.resolve({ data: null, error: { code: '57014' } }); }); await settle();
    expect(saves()).toHaveLength(2); expect(outside().split(NOT_SAVED)).toHaveLength(2);
  });
  it('four screens: the newest choice saved, so the older refusals arriving after it show no line (#9409)', async () => {
    const { writes, state } = await oldScreensAB();
    await refreshAs('c'); await click('Customize your Pulse');
    await click('Pin Campaign membership above This week'); await settle();
    await refreshAs('d');
    const PINNED = [entry('fixed:membership', true), ...STANDARD.slice(1)];
    state.server = answer(true, PINNED); await act(async () => { writes[2]!.resolve({ data: null, error: null }); }); await settle();
    await act(async () => { writes[1]!.resolve({ data: null, error: { code: '57014' } }); }); await settle();
    await act(async () => { writes[0]!.resolve({ data: null, error: { code: '57014' } }); }); await settle();
    expect(saves()).toHaveLength(3); expect(outside()).not.toContain('didn’t save');
  });
  it('Undo in flight behind a write that is out is withdrawn by Refresh with the line, never sent', async () => {
    const held = deferred<{ data: null; error: unknown }>();
    serve(() => answer(false), () => held.promise);
    await render('president'); await click('Customize your Pulse');
    await click('Take Campaign membership off your Pulse'); await settle();
    await click('Put Campaign membership back'); await settle();
    serve(() => answer(true, STANDARD.filter((item) => item.key !== 'fixed:membership')), () => held.promise);
    await click('Pull to refresh'); await settle();
    await act(async () => { held.resolve({ data: null, error: null }); }); await settle();
    expect(saves()).toHaveLength(1); expect(outside()).toContain(NOT_SAVED);
  });
});

// #14614: share a layout as a copy.
describe('sharing a Pulse layout as a copy (#14614)', () => {
  const DANA = '6f1c2b8e-1d2a-4c3b-9e8f-0a1b2c3d4e5f', OTHER = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const copy = [entry('fixed:meetings', true), entry('fixed:membership')];
  const mine = [entry('fixed:membership', true), entry(`saved:${C1}`)];
  let state = { customized: true, shared: false, shareFails: 0, listFails: 0 };
  beforeEach(() => {
    state = { customized: true, shared: false, shareFails: 0, listFails: 0 };
    runtime.load.mockResolvedValue(president());
    runtime.charts = [{ id: C1, title: 'My built chart', pinned: false, figures: { rows: [{ label: '2026-11', value: 30 }] } }];
    runtime.layoutRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'get_pulse_layout') return { data: { customized: state.customized, entries: state.customized ? mine : [], options: OPTIONS, shared: state.shared }, error: null };
      if (name === 'share_pulse_board') {
        if (state.shareFails-- > 0) return { data: null, error: { code: '08006', message: 'offline' } };
        state.shared = args.p_shared === true; return { data: { shared: state.shared }, error: null };
      }
      if (name === 'list_shared_pulse_boards') {
        if (state.listFails-- > 0) return { data: null, error: { code: '08006', message: 'offline' } };
        return { data: [{ share: DANA, name: 'Dana Rivera', entries: copy }, { share: OTHER, name: null, entries: [entry('fixed:membership')] }], error: null };
      }
      return { data: null, error: null };
    });
  });
  it('shares and stops sharing the layout row, and says what travels', async () => {
    state.shareFails = 1;
    await render('president'); await click('Customize your Pulse'); await settle();
    expect(sheet()).toContain('Only you see this layout.');
    await click('Share my layout with my campaign'); await settle();
    expect(sheet()).toContain('Your layout could not be shared. Nothing changed.');
    await click('Try again'); await settle();
    expect(calls('share_pulse_board')).toEqual([{ p_chapter_id: 'chapter-a', p_shared: true, p_hat: 'president' }, { p_chapter_id: 'chapter-a', p_shared: true, p_hat: 'president' }]);
    expect(sheet()).toContain('Your layout is shared with your campaign.');
    expect(sheet()).toContain('Each person gets only the cards they may see, never your built charts');
    expect(sheet()).toContain('Your campaign can copy this layout; nobody else’s Pulse changes unless they choose it.');
    await click('Stop sharing my layout'); await settle();
    expect(calls('share_pulse_board').at(-1)).toEqual({ p_chapter_id: 'chapter-a', p_shared: false, p_hat: 'president' });
    expect(sheet()).toContain('Your layout is no longer shared.');
    expect(saves()).toEqual([]);
  });
  it('asks for a layout change before sharing the standard set', async () => {
    state.customized = false;
    await render('president'); await click('Customize your Pulse'); await settle();
    expect(sheet()).toContain('Change your layout first to share it with your campaign.');
    expect(Array.from(host.querySelectorAll('button')).some((button) => button.textContent === 'Share my layout with my campaign')).toBe(false);
  });
  it('lists shared layouts only when asked, uses one as an ordinary save, and puts the layout back', async () => {
    state.listFails = 1;
    await render('president'); await click('Customize your Pulse'); await settle();
    expect(calls('list_shared_pulse_boards')).toEqual([]);
    await click('Show layouts shared in your campaign'); await settle();
    expect(sheet()).toContain('Shared layouts could not be loaded.');
    await click('Try again'); await settle();
    expect(calls('list_shared_pulse_boards')).toEqual([1, 2].map(() => ({ p_chapter_id: 'chapter-a', p_surface: 'phone', p_hat: 'president' })));
    expect(sheet()).toContain('Dana Rivera’s layout'); expect(sheet()).toContain('A campaign worker’s layout'); expect(sheet()).toContain('Cards you can see: 2');
    await click('Use Dana Rivera’s layout'); await settle();
    expect(saves()).toEqual([[...copy, entry(`saved:${C1}`)]]);
    expect(sheet()).toContain('Your Pulse is now a copy of Dana Rivera’s layout. Undo is available for thirty seconds.');
    // Beside the layout that was used, not at the top of a sheet scrolled out of sight.
    expect(sheet().indexOf('Your Pulse is now a copy of')).toBeGreaterThan(sheet().indexOf('Cards you can see: 2'));
    expect(sheet().indexOf('Your Pulse is now a copy of')).toBeLessThan(sheet().indexOf('A campaign worker’s layout'));
    // Closing the sheet forgets the shared list, never the Undo.
    await click('Close'); await click('Customize your Pulse');
    expect(sheet()).not.toContain('Cards you can see');
    expect(sheet().split('Your Pulse is now a copy of Dana Rivera’s layout.')).toHaveLength(2);
    expect(sheet().indexOf('Your Pulse is now a copy of')).toBeLessThan(sheet().indexOf('On your Pulse'));
    await click('Put your layout back'); await settle();
    expect(saves().at(-1)).toEqual(mine);
  });
  it('brings what a used layout did into view, and its button after Undo: the sheet jumps when the list above gets shorter', async () => {
    runtime.reveal.mockClear();
    const shown = () => (runtime.reveal.mock.lastCall?.[0] as HTMLElement | undefined);
    await render('president'); await click('Customize your Pulse'); await settle();
    await click('Show layouts shared in your campaign'); await settle();
    await click('Unpin Campaign membership'); await settle();
    expect(runtime.reveal).not.toHaveBeenCalled(); // An ordinary change leaves the page where it is.
    await click('Use Dana Rivera’s layout'); await settle();
    expect(runtime.reveal).toHaveBeenCalledTimes(1);
    expect(shown()?.textContent).toBe('Your Pulse is now a copy of Dana Rivera’s layout. Undo is available for thirty seconds.Undo');
    await click('Put your layout back'); await settle();
    expect(runtime.reveal).toHaveBeenCalledTimes(2);
    expect(shown()?.getAttribute('aria-label')).toBe('Use Dana Rivera’s layout');
  });
  it('still shows the shared list when its answer lands while a failed save is being read back', async () => {
    const list = deferred<{ data: unknown; error: null }>(), save = deferred<{ data: null; error: { code: string }; status: number }>(), read = deferred<unknown>();
    const plain = runtime.layoutRpc.getMockImplementation()!;
    let reads = 0;
    runtime.layoutRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'save_pulse_layout') return save.promise;
      if (name === 'list_shared_pulse_boards') return list.promise;
      if (name === 'get_pulse_layout' && reads++) await read.promise;
      return plain(name, args);
    });
    await render('president'); await click('Customize your Pulse'); await settle();
    await click('Unpin Campaign membership'); await click('Show layouts shared in your campaign');
    await act(async () => { save.resolve({ data: null, error: { code: '57014' }, status: 500 }); }); await settle();
    await act(async () => { list.resolve({ data: [{ share: DANA, name: 'Dana Rivera', entries: copy }], error: null }); }); await settle();
    await act(async () => { read.resolve(null); }); await settle();
    expect(sheet()).toContain('Dana Rivera’s layout');
    expect(sheet()).not.toContain('Checking shared layouts…');
  });
  it('counts only the cards of a shared layout that this screen draws, and leaves out one it draws none of', async () => {
    const plain = runtime.layoutRpc.getMockImplementation()!;
    runtime.layoutRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => name === 'list_shared_pulse_boards'
      ? { data: [{ share: DANA, name: 'Dana Rivera', entries: [...copy, entry('fixed:poll')] }, { share: OTHER, name: 'Sam Ortiz', entries: [entry('fixed:outcomes')] }], error: null } : plain(name, args));
    await render('president'); await click('Customize your Pulse'); await click('Show layouts shared in your campaign'); await settle();
    expect(sheet()).toContain('Dana Rivera’s layout'); expect(sheet()).toContain('Cards you can see: 2');
    expect(sheet()).not.toContain('Sam Ortiz');
  });
  it('says so when others share layouts this phone can draw nothing of, instead of that nobody shares', async () => {
    const plain = runtime.layoutRpc.getMockImplementation()!;
    runtime.layoutRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => name === 'list_shared_pulse_boards'
      ? { data: [{ share: OTHER, name: 'Sam Ortiz', entries: [entry('fixed:outcomes')] }], error: null } : plain(name, args));
    await render('president'); await click('Customize your Pulse'); await click('Show layouts shared in your campaign'); await settle();
    expect(sheet()).toContain('The layouts shared in your campaign have no cards this phone can show you right now.');
    expect(sheet()).not.toContain('No one else in your campaign is sharing');
  });
  it('counts a fixed card that would come back in place of the reader’s ready chart, once', async () => {
    const plain = runtime.layoutRpc.getMockImplementation()!, REACH = 'ready:notice-reach';
    runtime.layoutRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'get_pulse_layout') return { data: { customized: true, entries: [entry('fixed:membership'), entry(REACH)], options: [...OPTIONS, REACH], shared: false }, error: null };
      if (name === 'list_shared_pulse_boards') return { data: [{ share: DANA, name: 'Dana Rivera', entries: [entry('fixed:reach')] }, { share: OTHER, name: 'Sam Ortiz', entries: [entry('fixed:membership'), entry('fixed:reach'), entry(REACH)] }], error: null };
      return plain(name, args);
    });
    runtime.load.mockResolvedValue(withReach());
    await render('president'); await click('Customize your Pulse'); await click('Show layouts shared in your campaign'); await settle();
    const [dana, sam] = [sheet().indexOf('Dana Rivera’s layout'), sheet().indexOf('Sam Ortiz’s layout')];
    expect(dana).toBeGreaterThan(0);
    expect(sheet().slice(dana, sam)).toContain('Cards you can see: 1');
    expect(sheet().slice(sam)).toContain('Cards you can see: 2');
  });
  it('never calls a layout private or unchanged while its sharing is unknown, and settles it on request', async () => {
    await render('president'); await click('Customize your Pulse'); await settle();
    const answer = runtime.layoutRpc.getMockImplementation()!;
    let online = false;
    runtime.layoutRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'share_pulse_board') { await answer(name, args); throw new Error('connection lost'); }
      if (!online) throw new Error('connection lost');
      return answer(name, args);
    });
    await click('Share my layout with my campaign'); await settle();
    expect(sheet()).toContain('We couldn’t confirm whether your layout is shared.');
    expect(sheet()).not.toContain('Only you see this layout.');
    expect(sheet()).not.toContain('Nothing changed.');
    await click('Check again'); await settle();
    expect(sheet()).toContain('We couldn’t confirm whether your layout is shared.');
    // The question outlives the sheet: a share that stood is not read as a failed stop.
    await click('Close'); await click('Customize your Pulse'); await settle();
    expect(sheet()).toContain('We couldn’t confirm whether your layout is shared.');
    online = true;
    await click('Check again'); await settle();
    expect(sheet()).toContain('Your layout is shared with your campaign.');
    expect(sheet()).not.toContain('Sharing could not be stopped.');
    expect(sheet()).toContain('Stop sharing my layout');
    expect(sheet()).not.toContain('We couldn’t confirm');
  });
  it('does not call a layout private while a share is still being answered', async () => {
    await render('president'); await click('Customize your Pulse'); await settle();
    const answer = runtime.layoutRpc.getMockImplementation()!;
    let release!: () => void;
    runtime.layoutRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'share_pulse_board') await new Promise<void>((resolve) => { release = resolve; });
      return answer(name, args);
    });
    await click('Share my layout with my campaign');
    expect(sheet()).not.toContain('Only you see this layout.');
    release(); await settle();
    expect(sheet()).toContain('Your campaign can copy this layout');
  });
  it('offers no sharing where the server does not say whether a layout is shared, and Customize still works', async () => {
    runtime.layoutRpc.mockImplementation((name: string) => Promise.resolve(name === 'get_pulse_layout' ? answer(true, mine)
      : name === 'save_pulse_layout' ? { data: null, error: null } : { data: null, error: { code: 'PGRST202', message: 'not found' }, status: 404 }));
    await render('president'); await click('Customize your Pulse'); await settle();
    expect(sheet()).toContain('Only you see this layout.');
    expect(sheet()).not.toContain('Share your layout');
    expect(sheet()).not.toContain('Share my layout with my campaign');
    expect(sheet()).not.toContain('Show layouts shared in your campaign');
    await click('Unpin Campaign membership'); await settle();
    expect(saves().at(-1)).toEqual([entry('fixed:membership'), entry(`saved:${C1}`)]);
    expect(sheet()).not.toContain('Share your layout');
    expect(calls('share_pulse_board')).toEqual([]); expect(calls('list_shared_pulse_boards')).toEqual([]);
  });
  it('still says a layout did not load in a real outage', async () => {
    runtime.layoutRpc.mockImplementation(async () => ({ data: null, error: { code: 'PGRST001', message: 'connection lost' }, status: 503 }));
    await render('president'); await settle();
    expect(outside()).toContain('Your Pulse layout didn’t load. The standard Pulse is shown.');
  });
});

// #16622: a shared layout whose cards are withdrawn while its copy is being
// saved. The server refuses that save, and the next read no longer offers them.
describe.each<'en' | 'es'>(['en', 'es'])('a shared Pulse layout whose cards are withdrawn during its save (#16622) in %s', (language) => {
  const es = language === 'es';
  const DANA = '6f1c2b8e-1d2a-4c3b-9e8f-0a1b2c3d4e5f', LEE = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', BUILT = `saved:${C1}`;
  const W = 'ready:weekly-activity', M = 'ready:meeting-turnout', ALL = ['fixed:membership', 'fixed:meetings', W, M, BUILT];
  const OPEN = es ? 'Personaliza tu Pulso' : 'Customize your Pulse', SHOW = es ? 'Mostrar configuraciones compartidas en tu campaña' : 'Show layouts shared in your campaign';
  const AGAIN = es ? 'Volver a hacer este cambio' : 'Make this change again', BACK = es ? 'Restaurar tu configuración' : 'Put your layout back';
  const ADD_M = es ? 'Agregar Asistencia a reuniones a tu Pulso' : 'Add Meeting turnout to your Pulse';
  const use = (name: string) => es ? `Usar: Configuración de ${name}` : `Use ${name}’s layout`;
  const copyOf = (name: string) => es ? `Tu Pulso ahora es una copia de: Configuración de ${name}.` : `Your Pulse is now a copy of ${name}’s layout.`;
  const REFUSED = es ? 'No se permitió guardar este cambio en tu Pulso.' : 'This Pulse layout change was not allowed.';
  const own = [entry('fixed:membership', true), entry(BUILT)];
  const has = (label: string) => Array.from(host.querySelectorAll('button')).some((button) => button.textContent === label || button.getAttribute('aria-label') === label);
  let stored: Entry[] | null, options: string[], shares: Record<string, Entry[]>, hold: Promise<unknown> | null, down: boolean, lost: boolean;

  // Answers as the server does: a save naming a card not offered is refused,
  // and a saved list with no card left reads as the standard Pulse, while an
  // empty list stays the person's choice (20261221024000).
  beforeEach(() => {
    stored = own; options = ALL; hold = null; down = false; lost = false; shares = { [LEE]: [entry(M)], [DANA]: [entry(W)] };
    runtime.app.memberLanguage = language;
    runtime.load.mockResolvedValue(president());
    runtime.readyRpc.mockResolvedValue({ data: { state: 'withheld' }, error: null });
    runtime.charts = [{ id: C1, title: 'My built chart', pinned: false, figures: { rows: [{ label: '2026-11', value: 30 }] } }];
    runtime.layoutRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'get_pulse_layout') {
        const entries = (stored ?? []).filter(({ key }) => options.includes(key));
        return { data: { customized: stored !== null && (!stored.length || entries.length > 0), entries, options, shared: false }, error: null };
      }
      if (name === 'list_shared_pulse_boards') return { data: [{ share: LEE, name: 'Lee Park', entries: shares[LEE] }, { share: DANA, name: 'Dana Rivera', entries: shares[DANA] }], error: null };
      const next = args.p_entries as Entry[] | null;
      if (hold) await hold;
      if (down) return { data: null, error: { code: '57014' }, status: 500 };
      if (next?.some(({ key }) => !options.includes(key))) return { data: null, error: { code: '42501' }, status: 403 };
      stored = next;
      return lost ? NO_ANSWER : { data: null, error: null };
    });
  });
  const NO_ANSWER = { data: null, error: { code: '', message: 'reset' }, status: 0 };
  const withdraw = (...keys: string[]) => { options = options.filter((key) => !keys.includes(key)); };
  async function openShares() { await render('president'); await click(OPEN); await click(SHOW); await settle(); }
  function noCharts() { runtime.charts = []; options = options.filter((key) => key !== BUILT); }

  it('offers a later Add again when the only card of the saved copy was withdrawn', async () => {
    noCharts(); stored = null;
    await openShares(); await click(use('Dana Rivera')); await settle();
    expect(stored).toEqual([entry(W)]);
    withdraw(W);
    await click(ADD_M); await settle();
    expect(saves().at(-1)).toEqual([entry(W), entry(M)]);
    expect(sheet()).toContain(REFUSED);
    await click(AGAIN); await settle();
    expect(stored).toEqual([entry(M)]);
  });
  it('offers nothing when another device chose an empty Pulse meanwhile, which is not the standard one', async () => {
    noCharts(); stored = [entry(W)];
    await openShares(); withdraw(W); stored = [];
    await click(ADD_M); await settle();
    expect(sheet()).toContain(REFUSED); expect(has(AGAIN)).toBe(false);
    expect(stored).toEqual([]);
  });
  it('never makes an empty Pulse out of a change whose every card was withdrawn', async () => {
    noCharts(); stored = [entry(W)];
    await openShares(); withdraw(W);
    await click(es ? 'Fijar Actividad semanal encima de Esta semana' : 'Pin Weekly activity above This week'); await settle();
    expect(sheet()).toContain(REFUSED); expect(has(AGAIN)).toBe(false);
  });
  it.each([true, false])('keeps the layout and the earlier Undo when no shared card is left (a built chart: %s)', async (built) => {
    if (!built) { noCharts(); stored = [entry('fixed:membership', true)]; }
    const first = stored, tail = built ? [entry(BUILT)] : [];
    await openShares(); await click(use('Lee Park')); await settle();
    expect(stored).toEqual([entry(M), ...tail]);
    withdraw(W);
    await click(use('Dana Rivera')); await settle();
    expect(sheet()).toContain(REFUSED);
    expect(has(AGAIN)).toBe(false); expect(has(use('Dana Rivera'))).toBe(false);
    expect(stored).toEqual([entry(M), ...tail]);
    expect(sheet().split(copyOf('Lee Park'))).toHaveLength(2); expect(sheet()).not.toContain(copyOf('Dana Rivera'));
    await click(BACK); await settle();
    expect(stored).toEqual(first);
  });
  it('drops the earlier Undo when its thirty seconds ended before the refusal was read', async () => {
    await openShares(); await click(use('Lee Park')); await settle();
    withdraw(W);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 30_000);
    try { await click(use('Dana Rivera')); await settle(); } finally { clock.mockRestore(); }
    expect(sheet()).toContain(REFUSED); expect(has(BACK)).toBe(false);
  });
  it('drops the earlier Undo when another device changed the layout', async () => {
    await openShares(); await click(use('Lee Park')); await settle();
    withdraw(W); stored = [entry('fixed:meetings')];
    await click(use('Dana Rivera')); await settle();
    expect(sheet()).toContain(REFUSED); expect(has(BACK)).toBe(false); expect(has(AGAIN)).toBe(false);
  });
  it('makes a copy again with the shared cards that are left, and its Undo stays in sight', async () => {
    shares[DANA] = [entry(W), entry('fixed:meetings')];
    await openShares(); withdraw(W);
    await click(use('Dana Rivera')); await settle();
    await click(AGAIN); await settle();
    expect(stored).toEqual([entry('fixed:meetings'), entry(BUILT)]);
    expect(sheet()).toContain(copyOf('Dana Rivera'));
    await click(BACK); await settle();
    expect(stored).toEqual(own);
  });
  it('keeps the earlier Undo through a retry that fails too', async () => {
    shares[DANA] = [entry(W), entry('fixed:meetings')];
    await openShares(); await click(use('Lee Park')); await settle();
    withdraw(W); await click(use('Dana Rivera')); await settle();
    withdraw('fixed:meetings'); await click(AGAIN); await settle();
    expect(has(AGAIN)).toBe(false); expect(sheet()).toContain(copyOf('Lee Park'));
    await click(BACK); await settle();
    expect(stored).toEqual(own);
  });
  it('a copy queued behind a refused one is undone to the layout that was saved', async () => {
    const gate = deferred<unknown>();
    await openShares(); hold = gate.promise;
    await click(use('Dana Rivera')); await click(use('Lee Park')); await settle();
    expect(saves()).toEqual([[entry(W), entry(BUILT)]]);
    withdraw(W); hold = null;
    await act(async () => { gate.resolve(null); }); await settle();
    expect(stored).toEqual(own);
    await click(AGAIN); await settle();
    expect(stored).toEqual([entry(M), entry(BUILT)]); expect(sheet()).toContain(copyOf('Lee Park'));
    await click(BACK); await settle();
    expect(stored).toEqual(own);
  });
  it('an Add queued behind a refused copy is made again on the layout that was saved', async () => {
    const gate = deferred<unknown>();
    await openShares(); hold = gate.promise;
    await click(use('Dana Rivera')); await click(ADD_M); await settle();
    withdraw(W); hold = null;
    await act(async () => { gate.resolve(null); }); await settle();
    expect(stored).toEqual(own);
    await click(AGAIN); await settle();
    expect(stored).toEqual([...own, entry(M)]);
  });
  it('an Add queued behind two copies, the first saved and the second refused, is made on the saved one', async () => {
    const first = deferred<unknown>(), second = deferred<unknown>();
    await openShares(); hold = first.promise;
    await click(use('Lee Park')); await click(use('Dana Rivera')); await settle();
    hold = second.promise; await act(async () => { first.resolve(null); }); await settle();
    expect(saves()).toEqual([[entry(M), entry(BUILT)], [entry(W), entry(BUILT)]]);
    await click(es ? 'Agregar ¿Puede actuar la campaña? a tu Pulso' : 'Add Can the campaign act? to your Pulse');
    withdraw(W); hold = null;
    await act(async () => { second.resolve(null); }); await settle();
    await click(AGAIN); await settle();
    expect(stored).toEqual([entry(M), entry(BUILT), entry('fixed:meetings')]);
  });
  it('never offers a change again that keeps nothing of the copy it was made on', async () => {
    shares[DANA] = [entry(W), entry('fixed:meetings')];
    const gate = deferred<unknown>();
    await openShares(); hold = gate.promise;
    await click(use('Dana Rivera')); await click(es ? 'Quitar ¿Puede actuar la campaña? de tu Pulso' : 'Take Can the campaign act? off your Pulse'); await settle();
    withdraw(W); hold = null;
    await act(async () => { gate.resolve(null); }); await settle();
    expect(has(AGAIN)).toBe(false); expect(stored).toEqual(own);
  });
  it('an Add on a queued copy that is made again still knows the layout that was saved', async () => {
    const first = deferred<unknown>(), second = deferred<unknown>();
    await openShares(); hold = first.promise;
    await click(use('Dana Rivera')); await click(use('Lee Park')); await settle();
    withdraw(W); hold = null;
    await act(async () => { first.resolve(null); }); await settle();
    hold = second.promise; await click(AGAIN); await settle();
    await click(es ? 'Agregar ¿Puede actuar la campaña? a tu Pulso' : 'Add Can the campaign act? to your Pulse');
    withdraw(M); hold = null;
    await act(async () => { second.resolve(null); }); await settle();
    await click(AGAIN); await settle();
    expect(stored).toEqual([...own, entry('fixed:meetings')]);
  });
  it('an Add on an unsaved copy survives a second failure without deleting the saved cards', async () => {
    const gate = deferred<unknown>();
    await openShares(); hold = gate.promise; down = true;
    await click(use('Dana Rivera')); await click(ADD_M); await settle();
    hold = null; await act(async () => { gate.resolve(null); }); await settle();
    down = false; withdraw(W);
    await click(AGAIN); await settle();
    expect(saves().at(-1)).toEqual([entry(W), entry(BUILT), entry(M)]); expect(stored).toEqual(own);
    await click(AGAIN); await settle();
    expect(stored).toEqual([...own, entry(M)]);
  });
  it('keeps the earlier Undo when a copy is undone while it is still being saved, then refused', async () => {
    await openShares(); await click(use('Lee Park')); await settle();
    const gate = deferred<unknown>(); hold = gate.promise;
    await click(use('Dana Rivera')); await click(BACK); await settle();
    withdraw(W); hold = null;
    await act(async () => { gate.resolve(null); }); await settle();
    expect(stored).toEqual([entry(M), entry(BUILT)]); expect(sheet()).toContain(copyOf('Lee Park'));
    await click(BACK); await settle();
    expect(stored).toEqual(own);
  });
  // The Undo of a copy that is still being saved ends that copy: what comes next is a change of the layout before it.
  const TAKE_MEETINGS = es ? 'Quitar ¿Puede actuar la campaña? de tu Pulso' : 'Take Can the campaign act? off your Pulse';
  const ADD_MEETINGS = es ? 'Agregar ¿Puede actuar la campaña? a tu Pulso' : 'Add Can the campaign act? to your Pulse';
  const RESET = es ? 'Volver a los gráficos predeterminados' : 'Back to the standard set';
  it('offers a Take off again after the copy before it was undone during the same failing save', async () => {
    const mine = [entry('fixed:membership', true), entry('fixed:meetings'), entry(BUILT)], gate = deferred<unknown>();
    stored = mine; await openShares(); hold = gate.promise;
    await click(use('Dana Rivera')); await click(BACK); await click(TAKE_MEETINGS); await settle();
    withdraw(W); hold = null;
    await act(async () => { gate.resolve(null); }); await settle();
    expect(stored).toEqual(mine);
    await click(AGAIN); await settle();
    expect(stored).toEqual(own);
  });
  it('a change after the second of two copies was undone is made on the first one alone', async () => {
    const gate = deferred<unknown>();
    await openShares(); hold = gate.promise; down = true;
    await click(use('Lee Park')); await click(use('Dana Rivera')); await click(BACK); await click(ADD_MEETINGS); await settle();
    hold = null; await act(async () => { gate.resolve(null); }); await settle();
    down = false; withdraw(M);
    await click(AGAIN); await settle();
    expect(saves().at(-1)).toEqual([entry(M), entry(BUILT), entry('fixed:meetings')]);
    await click(AGAIN); await settle();
    // Lee's card is gone, so the change goes onto the person's own layout, with nothing of either copy.
    expect(stored).toEqual([...own, entry('fixed:meetings')]);
  });
  it('a change after an undone second copy stands on the first one, which was saved meanwhile', async () => {
    const first = deferred<unknown>(), second = deferred<unknown>();
    await openShares(); hold = first.promise;
    await click(use('Lee Park')); await click(use('Dana Rivera')); await settle();
    hold = second.promise; await act(async () => { first.resolve(null); }); await settle();
    await click(BACK); await click(ADD_MEETINGS); await settle();
    withdraw(W, M); hold = null;
    await act(async () => { second.resolve(null); }); await settle();
    // Lee's layout is the one saved, so nothing of the person's earlier layout comes back.
    expect(stored).toEqual([entry(M), entry(BUILT)]);
    await click(AGAIN); await settle();
    expect(stored).toEqual([entry(BUILT), entry('fixed:meetings')]);
  });
  it('a change after a Reset was undone still knows the copy it stands on', async () => {
    const gate = deferred<unknown>();
    await openShares(); hold = gate.promise;
    await click(use('Dana Rivera')); await click(RESET); await click(BACK); await click(ADD_M); await settle();
    withdraw(W); hold = null;
    await act(async () => { gate.resolve(null); }); await settle();
    await click(AGAIN); await settle();
    expect(stored).toEqual([...own, entry(M)]);
  });
  it('a ready chart added on a refused copy still takes the place of its fixed card', async () => {
    const REACH = 'ready:notice-reach', gate = deferred<unknown>();
    runtime.load.mockResolvedValue(withReach()); options = [...ALL, 'fixed:reach', REACH]; stored = [entry('fixed:reach'), ...own];
    await openShares(); hold = gate.promise;
    await click(use('Dana Rivera')); await click(es ? 'Agregar Alcance de los avisos a tu Pulso' : 'Add Notice reach to your Pulse'); await settle();
    withdraw(W); hold = null;
    await act(async () => { gate.resolve(null); }); await settle();
    await click(AGAIN); await settle();
    expect(stored).toEqual([...own, entry(REACH)]);
  });
  // What a change made again must end as, whatever happened to its first save
  // (PULSE/PLAN.md of Dec 30, 2026): the phone repeats what the person pressed.
  const UNNAMED = es ? 'Esta configuración está guardada. No pudimos confirmar que se guardó desde este teléfono, así que no se puede deshacer.' : 'This layout is saved. We couldn’t confirm that this phone saved it, so Undo isn’t available.';
  const UNPLACED = es ? 'Tu cambio se hizo de nuevo, pero un gráfico no se pudo poner en el lugar que elegiste.' : 'Your change was made again, but one chart could not be put in the place you chose.';
  const UNSAVED = es ? /no se guard|No pudimos confirmar el cambio/i : /didn’t save|couldn’t confirm your Pulse layout change/;
  const TURNOUT = es ? 'Participación en la última votación' : 'Latest vote turnout', REACH = es ? 'Alcance de tus avisos publicados' : 'Your published notice reach', MEETING = es ? 'Asistencia a reuniones' : 'Meeting turnout';
  const raise = (title: string) => es ? `Subir ${title}` : `Move ${title} up`, lower = (title: string) => es ? `Bajar ${title}` : `Move ${title} down`;
  const A = entry('fixed:turnout'), B = entry('fixed:reach'), X = entry('fixed:meetings'), copyA = [entry(M), entry(BUILT)];
  // Holds the first save; end() lets it finish the way the test set up.
  function holding() { const gate = deferred<unknown>(); hold = gate.promise; return async () => { hold = null; await act(async () => { gate.resolve(null); }); await settle(); }; }
  async function twoCopiesOneUndone() { await click(use('Lee Park')); await click(use('Dana Rivera')); await click(BACK); await settle(); }

  it('a first copy that arrived without an answer stays, says why it has no Undo, and offers none', async () => {
    await openShares(); const end = holding(); lost = true;
    await twoCopiesOneUndone(); await end();
    expect(stored).toEqual(copyA); expect(saves()).toHaveLength(1);
    expect(sheet()).toContain(UNNAMED); expect(sheet()).not.toMatch(UNSAVED); expect(has(BACK)).toBe(false); expect(has(AGAIN)).toBe(false);
    // The next change ends the sentence.
    lost = false; await click(ADD_MEETINGS); await settle();
    expect(stored).toEqual([...copyA, X]); expect(sheet()).not.toContain(UNNAMED);
  });
  it('says the same when another device saved that layout, and never writes over it', async () => {
    await openShares(); const end = holding();
    const serve = runtime.layoutRpc.getMockImplementation()!;
    runtime.layoutRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name !== 'save_pulse_layout') return serve(name, args);
      await hold; stored = copyA; return NO_ANSWER; // the other device's save, not this one
    });
    await click(use('Lee Park')); await settle(); await end();
    expect(sheet()).toContain(UNNAMED); expect(has(BACK)).toBe(false); expect(has(AGAIN)).toBe(false);
    expect(stored).toEqual(copyA); expect(saves()).toHaveLength(1);
  });
  it('offers nothing after a lost answer when another device saved a different layout', async () => {
    await openShares(); const end = holding();
    runtime.layoutRpc.mockImplementationOnce(async () => { await hold; stored = [X]; return NO_ANSWER; });
    await click(use('Lee Park')); await settle(); await end();
    expect(sheet()).toMatch(UNSAVED); expect(sheet()).not.toContain(UNNAMED); expect(has(BACK)).toBe(false); expect(has(AGAIN)).toBe(false);
    expect(stored).toEqual([X]);
  });
  it('says nothing about Undo after a lost answer to a change that never had one, or once its time was over', async () => {
    let time = Date.now(); const clock = vi.spyOn(Date, 'now').mockImplementation(() => time);
    try {
      await openShares(); lost = true;
      await click(ADD_M); await settle();
      expect(stored).toEqual([...own, entry(M)]); expect(sheet()).not.toMatch(UNSAVED); expect(sheet()).not.toContain(UNNAMED);
      const end = holding(); await click(use('Dana Rivera')); await settle(); time += 30_000; await end();
      expect(stored).toEqual([entry(W), entry(BUILT)]); expect(sheet()).not.toMatch(UNSAVED); expect(sheet()).not.toContain(UNNAMED);
    } finally { clock.mockRestore(); }
  });
  it.each(['in Customize', 'on the Pulse page'])('makes the first copy again after the second was undone, and gives a screen reader its Undo %s', async (place) => {
    await openShares(); const end = holding(); down = true;
    await twoCopiesOneUndone(); if (place === 'on the Pulse page') await click('Close');
    await end(); down = false; expect(stored).toEqual(own);
    await click(AGAIN); await settle();
    expect(stored).toEqual(copyA); expect(place === 'in Customize' ? sheet() : outside()).toContain(copyOf('Lee Park')); expect(focused()).toBe(BACK);
    await click(BACK); await settle();
    expect(stored).toEqual(own);
  });
  it('gives no Undo of that first copy when another change came after it', async () => {
    await openShares(); const end = holding(); down = true;
    await twoCopiesOneUndone(); await click(ADD_MEETINGS); await end();
    down = false; await click(AGAIN); await settle();
    expect(stored).toEqual([...copyA, X]); expect(has(BACK)).toBe(false);
  });
  it.each([false, true])('does not call a copy unsaved that is saved when the screen is built again (answer lost: %s)', async (noAnswer) => {
    await openShares(); const end = holding(); lost = noAnswer;
    await click(use('Lee Park')); await settle();
    runtime.app.session = { access_token: `refreshed-${language}-${noAnswer}`, user: { id: 'person-a' } };
    await render('president'); await end();
    expect(stored).toEqual(copyA); expect(host.textContent).not.toMatch(UNSAVED); expect(host.textContent).not.toContain(UNNAMED); expect(has(AGAIN)).toBe(false); expect(has(BACK)).toBe(false);
  });
  // Dana's copy also holds the ballot and notice cards, which have no figures here, so it is refused as a whole once its one drawn card is gone.
  async function onRefusedCopy(mine: Entry[], ...presses: string[]) {
    options = [...options, 'fixed:turnout', 'fixed:reach']; stored = mine;
    await openShares(); const end = holding();
    await click(use('Dana Rivera')); for (const label of presses) await click(label);
    await settle(); withdraw(W); await end(); expect(stored).toEqual(mine);
    if (has(AGAIN)) { await click(AGAIN); await settle(); }
  }
  it('moves only the built chart that was moved, and leaves the cards in their order', async () => {
    const C2 = '22222222-2222-4222-8222-222222222222', SECOND = `saved:${C2}`;
    runtime.charts = [...runtime.charts!, { ...runtime.charts![0]!, id: C2, title: 'Second chart' }]; options = [...ALL, SECOND];
    shares[DANA] = [entry(W), B, A];
    await onRefusedCopy([A, B, entry(BUILT), entry(SECOND)], raise('Second chart'));
    expect(stored).toEqual([A, B, entry(SECOND), entry(BUILT)]);
  });
  it('an added card keeps the move to the top it was given', async () => {
    shares[DANA] = [entry(W), A, B];
    await onRefusedCopy([A, B, entry(BUILT)], ADD_M, raise(MEETING), raise(MEETING), raise(MEETING));
    // The built chart changes places with a card it was between, as in every press: the two kinds are listed apart.
    expect(stored).toEqual([entry(M), A, entry(BUILT), B]); expect(sheet()).not.toContain(UNPLACED);
  });
  it('moves the card that was moved, not the one it passed or one in between', async () => {
    shares[DANA] = [entry(W), A, B];
    await onRefusedCopy([A, X, B, entry(BUILT)], ADD_M, raise(REACH));
    expect(stored).toEqual([B, A, X, entry(BUILT), entry(M)]);
  });
  it('moves the other card of the two when that one was pressed', async () => {
    shares[DANA] = [entry(W), A, B];
    await onRefusedCopy([A, X, B, entry(BUILT)], ADD_M, lower(TURNOUT));
    expect(stored).toEqual([X, B, A, entry(BUILT), entry(M)]);
  });
  it('an Add leaves the saved cards in their order, also those with no figures', async () => {
    shares[DANA] = [entry(W), B, A];
    await onRefusedCopy([A, X, B, entry(BUILT)], ADD_M);
    expect(stored).toEqual([A, X, B, entry(BUILT), entry(M)]);
  });
  it('a move and the move back leave nothing to make again', async () => {
    shares[DANA] = [entry(W), A, B];
    await onRefusedCopy([B, A, entry(BUILT)], raise(REACH), lower(REACH));
    expect(stored).toEqual([B, A, entry(BUILT)]); expect(has(AGAIN)).toBe(false); expect(saves()).toHaveLength(1);
  });
  it('says so when an added card cannot be put in its place, because what it was moved past is gone', async () => {
    await onRefusedCopy(own, ADD_M, raise(MEETING));
    // Membership is no neighbour the person saw while they moved the card.
    expect(stored).toEqual([...own, entry(M)]); expect(sheet()).toContain(UNPLACED);
    await click(ADD_MEETINGS); await settle(); expect(sheet()).not.toContain(UNPLACED);
  });
  it('still says so when making it again failed the first time', async () => {
    await openShares(); const end = holding();
    await click(use('Dana Rivera')); await click(ADD_M); await click(raise(MEETING)); await settle(); withdraw(W); await end();
    down = true; await click(AGAIN); await settle(); expect(stored).toEqual(own); expect(sheet()).not.toContain(UNPLACED);
    down = false; await click(AGAIN); await settle();
    expect(stored).toEqual([...own, entry(M)]); expect(sheet()).toContain(UNPLACED);
  });
  // An added card whose move cannot be repeated, up to the press that makes the change again.
  async function unplacedAgain() {
    await openShares(); const end = holding();
    await click(use('Dana Rivera')); await click(ADD_M); await click(raise(MEETING)); await settle(); withdraw(W); await end();
  }
  const OFF_M = es ? 'Quitar Asistencia a reuniones de tu Pulso' : 'Take Meeting turnout off your Pulse', M_BACK = es ? 'Volver a colocar Asistencia a reuniones' : 'Put Meeting turnout back';
  it('still says so when the save arrived and its answer was lost', async () => {
    await unplacedAgain(); lost = true; await click(AGAIN); await settle();
    expect(stored).toEqual([...own, entry(M)]); expect(sheet()).not.toMatch(UNSAVED); expect(sheet()).toContain(UNPLACED);
    lost = false; await click(ADD_MEETINGS); await settle(); expect(sheet()).not.toContain(UNPLACED);
  });
  it.each(['saved', 'refused'])('still says so when another button was pressed before the answer, and that press is %s', async (then) => {
    await unplacedAgain(); const end = holding(); await click(AGAIN); await click(ADD_MEETINGS);
    if (then === 'refused') withdraw(X.key);
    await end();
    expect(stored).toEqual([...own, entry(M), ...(then === 'saved' ? [X] : [])]); expect(sheet()).toContain(UNPLACED);
  });
  it.each([false, true])('of a chart taken off before the answer, says so only when that was undone (%s)', async (undone) => {
    await unplacedAgain(); const end = holding(); await click(AGAIN); await click(OFF_M); if (undone) await click(M_BACK);
    await end();
    expect(stored).toEqual(undone ? [...own, entry(M)] : own); expect(sheet().includes(UNPLACED)).toBe(undone);
  });
  // The person's own layout lost its only card before the read, so the server
  // answers with the standard set (20261221024000). What is made again, and its Undo, start from that.
  const TWO = '22222222-2222-4222-8222-222222222222', STANDARD_CARD = es ? 'Membresía de la campaña' : 'Campaign membership';
  async function onlyCardWithdrawn(...presses: string[]) {
    stored = [entry(W)]; await openShares(); const end = holding(); down = true;
    for (const label of presses) await click(label);
    await settle(); withdraw(W); await end(); down = false; expect(stored).toEqual([entry(W)]);
  }
  it.each([false, true])('undoes a copy made again to the standard set when the only card of the own layout was withdrawn (a built chart beside it: %s)', async (built) => {
    if (!built) noCharts();
    await onlyCardWithdrawn(use('Lee Park')); expect(outside()).toContain(STANDARD_CARD);
    await click(AGAIN); await settle();
    expect(stored).toEqual([entry(M), ...(built ? [entry(BUILT)] : [])]); expect(outside()).not.toContain(STANDARD_CARD);
    await click(BACK); await settle();
    expect(saves().at(-1)).toBeNull(); expect(stored).toBeNull(); expect(outside()).toContain(STANDARD_CARD);
  });
  it('undoes a copy made again to the empty Pulse the person had chosen', async () => {
    noCharts(); stored = []; await openShares(); const end = holding(); down = true;
    await click(use('Lee Park')); await settle(); withdraw(W); await end(); down = false;
    await click(AGAIN); await settle(); expect(stored).toEqual([entry(M)]);
    await click(BACK); await settle();
    expect(saves().at(-1)).toEqual([]); expect(outside()).not.toContain(STANDARD_CARD);
  });
  // Decided: no repeat here. The Undo went back to the empty Pulse, which is what is
  // saved, so no press is left to repeat. Its list differs from the saved one only by
  // the built chart, which the Pulse draws whether or not a layout names it, so making
  // the change again would change nothing the person can see.
  it('offers nothing when a copy on an empty Pulse with a built chart was undone while its save failed', async () => {
    stored = []; await openShares(); const end = holding(); down = true;
    await click(use('Lee Park')); await click(BACK); await settle(); await end(); down = false;
    expect(stored).toEqual([]); expect(has(AGAIN)).toBe(false); expect(has(BACK)).toBe(false);
    expect(sheet()).toContain('My built chart'); expect(has(ADD_M)).toBe(true); expect(outside()).not.toContain(STANDARD_CARD);
  });
  it('does not offer the standard set again when it is what the read shows', async () => {
    noCharts(); await onlyCardWithdrawn(RESET);
    expect(outside()).toContain(STANDARD_CARD); expect(has(AGAIN)).toBe(false); expect(has(BACK)).toBe(false);
  });
  it('makes an Add again after its layout lost its only card', async () => {
    noCharts(); await onlyCardWithdrawn(ADD_M); await click(AGAIN); await settle();
    expect(stored).toEqual([entry(M)]); expect(has(BACK)).toBe(false);
  });
  it('makes a move of a built chart again after its layout lost its only card', async () => {
    runtime.charts = [...runtime.charts!, { ...runtime.charts![0]!, id: TWO, title: 'Second chart' }]; options = [...ALL, `saved:${TWO}`];
    await onlyCardWithdrawn(raise('Second chart')); await click(AGAIN); await settle();
    expect(stored).toEqual([entry(`saved:${TWO}`), entry(BUILT)]); expect(has(BACK)).toBe(false);
  });
  it('makes two Adds and their swap again after the layout lost its only card', async () => {
    noCharts(); await onlyCardWithdrawn(ADD_M, ADD_MEETINGS, raise(es ? '¿Puede actuar la campaña?' : 'Can the campaign act?')); await click(AGAIN); await settle();
    expect(stored).toEqual([X, entry(M)]); expect(sheet()).not.toContain(UNPLACED); expect(has(BACK)).toBe(false);
  });
  it('offers nothing when another device changed the layout before the read', async () => {
    await openShares(); const end = holding(); down = true;
    await click(use('Lee Park')); await settle();
    stored = [X]; await end(); down = false;
    expect(has(AGAIN)).toBe(false); expect(has(BACK)).toBe(false); expect(stored).toEqual([X]);
  });
  // An older limit, kept as it was: the server compares nothing when it saves.
  it('still writes over a layout another device saves after that read', async () => {
    await openShares(); down = true; await click(use('Lee Park')); await settle();
    down = false; stored = [X]; await click(AGAIN); await settle();
    expect(stored).toEqual(copyA);
  });
  it('uses only the shared cards still offered', async () => {
    shares[DANA] = [entry(W), entry('fixed:meetings')]; withdraw(W);
    await openShares(); await click(use('Dana Rivera')); await settle();
    expect(saves()).toEqual([[entry('fixed:meetings'), entry(BUILT)]]); expect(sheet()).not.toContain(REFUSED);
  });
});

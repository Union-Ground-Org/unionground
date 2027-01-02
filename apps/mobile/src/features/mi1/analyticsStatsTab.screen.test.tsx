// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, render, setPlatform, type Rendered } from '../../testing/reactNativeStandIn';

// BUG-UG-COUNTS-AND-STATUSES-DISAGREE-BETWEEN-PAGES-20261122 (#9533),
// iOS demo walk of Nov 24, 2026: the Steward's Organization analytics >
// Statistics read "Open issues 0" when no group of cases had reached the
// privacy floor. The tab now shows no number and the website's reason.
const port = vi.hoisted(() => ({ app: { memberLanguage: 'en' } as Record<string, unknown> }));
// The charts on this screen (Pareto #13175, Sankey #13244) draw with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../components/ui', async () => {
  const ui = await import('../../testing/uiStandIn');
  return { ...ui, StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, body, action) };
});
vi.mock('../../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../../components/QuarterlySurveyGate', () => ({ QuarterlySurveyGate: ({ children }: { children: ReactNode }) => children }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
// Mobile CI installs only apps/mobile. Use the shared implementation without
// requiring the web re-export's package link in root node_modules (as
// analyticsNative.test.ts does).
vi.mock('../../../../../src/lib/featureSwitches.js', () => import('../../../../../src/lib/shared-core/featureSwitches.js'));

import { AnalyticsTab } from './AnalyticsCoreScreen';

const desk = (overview: Record<string, unknown>) => ({ stats: { overview: { chapterCount: 6, ...overview } } });
let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; port.app = { memberLanguage: 'en' }; });

describe('Organization analytics > Statistics (#9533)', () => {
  it.each([
    ['en', 'Open issues', "No issue figures to show yet. Issue groups can appear only when they meet the organization's privacy minimum (at least 25 people)."],
    ['es', 'Asuntos abiertos', 'Todavía no hay cifras de asuntos para mostrar. Los grupos de asuntos solo pueden mostrarse si alcanzan el mínimo de privacidad de la organización (al menos 25 personas).'],
  ])('shows no issue number and the reason when no group reached the floor (%s)', async (language, open, reason) => {
    port.app = { memberLanguage: language };
    screen = await render(h(AnalyticsTab, { desk: desk({ caseGroups: 0, openCases: 0, resolvedCases: 0, resolutionRate: null }), tab: 'stats' }));
    const text = screen.container.textContent ?? '';
    expect(text).toContain(reason);
    expect(text).not.toContain(open + '0');
    expect(text).toContain(open + '—');
  });

  it('shows the numbers when issue groups are published', async () => {
    screen = await render(h(AnalyticsTab, { desk: desk({ caseGroups: 4, openCases: 31, resolvedCases: 9, resolutionRate: 23 }), tab: 'stats' }));
    const text = screen.container.textContent ?? '';
    expect(text).toContain('Open issues31');
    expect(text).toContain('Resolution rate23%');
    expect(text).not.toContain('No issue figures to show yet');
  });

  it.each([
    ['en', 'In 3 of 6 campaigns', 'Hidden while a campaign has fewer than 25 workers',
      ['Open issues40', 'Resolved issues10', 'Resolution rate20%', 'Campaigns6']],
    ['es', 'En 3 de 6 campañas', 'Oculto mientras una campaña tenga menos de 25 trabajadores',
      ['Asuntos abiertos40', 'Asuntos resueltos10', 'Tasa de resolución20%', 'Campañas6']],
  ] satisfies ['en' | 'es', string, string, string[]][])(
    'shows published campaign totals with their scope and no hidden-figure reason (%s)',
    async (language, scope, hidden, metrics) => {
      port.app = { memberLanguage: language };
      const overview = { caseGroups: 3, openCases: null, resolvedCases: null, resolutionRate: null, casesSuppressed: true, publishedChapterTotals: { chapters: 3, of: 6, openCases: 40, resolvedCases: 10, resolutionRate: 20 } };
      screen = await render(h(AnalyticsTab, { desk: desk(overview), tab: 'stats' }));
      const text = screen.container.textContent ?? '';
      for (const metric of metrics) expect(text).toContain(metric);
      expect(text).toContain(scope);
      expect(text).not.toContain(hidden);
    },
  );

  // Tooling ledger 1573: the issue-to-status Sankey sits under the Open and
  // Resolved totals, so one flow under the floor would be their difference
  // from the shown flows; the chart is withheld whole, in both languages.
  it.each([
    ['en', 'This chart is hidden: a group has fewer than 25, and showing the others would let its number be worked out from the totals.'],
    ['es', 'Este gráfico está oculto: un grupo tiene menos de 25, y mostrar los demás permitiría calcular su número a partir de los totales.'],
  ])('withholds the issue-to-status Sankey whole when one flow is under the floor (%s)', async (language, line) => {
    port.app = { memberLanguage: language };
    const flows = [
      { from: 'Discipline', to: 'active', value: 60 },
      { from: 'Discipline', to: 'resolved', value: 40 },
      { from: 'Pay', to: 'resolved', value: 30 },
      { from: 'Pay', to: 'active', value: 5 },
    ];
    const withFlows = { stats: { ...desk({ caseGroups: 4, openCases: 65, resolvedCases: 70, resolutionRate: 52, minCohort: 25 }).stats, grievanceFlows: flows } };
    screen = await render(h(AnalyticsTab, { desk: withFlows, tab: 'stats' }));
    const text = screen.container.textContent ?? '';
    expect(text).toContain(line);
    expect(text).not.toMatch(/Pay|Discipline/);
  });

  it('says why when the organization total is hidden and no campaign totals are published', async () => {
    screen = await render(h(AnalyticsTab, { desk: desk({ caseGroups: 3, openCases: null, resolvedCases: null, resolutionRate: null, casesSuppressed: true }), tab: 'stats' }));
    const text = screen.container.textContent ?? '';
    expect(text).toContain('Hidden while a campaign has fewer than 25 workers. Campaigns shows the rest.');
    expect(text).toContain('Open issues—');
    expect(text).not.toMatch(/In \d+ of \d+ chapters/u);
  });
});


// Record #12818: the four usage totals are
// stat tiles, two by two, each a label over its figure and read as one item.
describe('Portal usage as stat tiles (item 4 A)', () => {
  const spoken = (root: Element) => [...root.querySelectorAll('[aria-label]')].map((element) => element.getAttribute('aria-label'));

  it('reads each total as one tile: its label, then its figure', async () => {
    screen = await render(h(AnalyticsTab, { desk: { usage: { totalViews: 3412, dau: 58, wau: 214, mau: 506 } }, tab: 'usage' }));
    expect(spoken(screen.container)).toEqual(expect.arrayContaining(['Views · 30 days: 3,412', 'Daily actors: 58', 'Weekly actors: 214', 'Monthly actors: 506']));
    expect(screen.container.textContent).toBe('Views · 30 days3,412Daily actors58Weekly actors214Monthly actors506');
  });

  it('shows a dash in a tile whose total did not load', async () => {
    screen = await render(h(AnalyticsTab, { desk: { usage: { totalViews: 80, dau: null, wau: 13, mau: 26 } }, tab: 'usage' }));
    expect(spoken(screen.container)).toContain('Daily actors: —');
  });

  // Tooling ledger 1520: a total held under the privacy floor says so, with
  // its reason, as the website's tile does (2.11); only a total that did not
  // load keeps the dash.
  it.each<['en' | 'es', string, string]>([
    ['en', 'Daily actors: Hidden to protect small groups. Shows once at least 25 people are counted.', 'Views · 30 days: Hidden to protect small groups. Shows once at least 25 people are counted.'],
    ['es', 'Personas activas por día: Oculto para proteger grupos pequeños. Aparece cuando se cuentan al menos 25 personas.', 'Visualizaciones · 30 días: Oculto para proteger grupos pequeños. Aparece cuando se cuentan al menos 25 personas.'],
  ])('reads a total held under the privacy floor as Hidden with its reason in %s', async (language, daily, views) => {
    port.app = { memberLanguage: language };
    screen = await render(h(AnalyticsTab, { desk: { usage: {
      totalViews: null, totalViewsSuppressed: true, minCohort: 25, dau: null, wau: 13, mau: null,
      suppressed: { dau: true, wau: false, mau: false },
    } }, tab: 'usage' }));
    const read = spoken(screen.container);
    expect(read).toEqual(expect.arrayContaining([daily, views]));
    expect(read.some((line) => line?.endsWith(': —'))).toBe(true);
    expect(screen.container.textContent).not.toContain('Daily actors—');
  });

  // Tooling ledger 1696: held attendance totals read Hidden with the one
  // small-group reason (2.11), never a claim that the hidden total is small,
  // on both phones.
  it.each<['en' | 'es', 'ios' | 'android', string[], string]>([
    ['en', 'ios', ['Check-ins', 'Hidden', 'Average per meeting', 'Hidden', 'Hidden to protect a small group.'], 'Sin mostrar'],
    ['en', 'android', ['Check-ins', 'Hidden', 'Average per meeting', 'Hidden', 'Hidden to protect a small group.'], 'Sin mostrar'],
    ['es', 'ios', ['Asistencias registradas', 'Oculto', 'Promedio por reunión', 'Oculto', 'Oculto para proteger a un grupo pequeño.'], 'Sin mostrar'],
    ['es', 'android', ['Asistencias registradas', 'Oculto', 'Promedio por reunión', 'Oculto', 'Oculto para proteger a un grupo pequeño.'], 'Sin mostrar'],
  ])('reads held attendance totals as Hidden with the small-group reason in %s on %s', async (language, os, order, absent) => {
    setPlatform(os);
    try {
      port.app = { memberLanguage: language };
      screen = await render(h(AnalyticsTab, { desk: { attendance: { enoughData: true, totals: { events: 10, suppressed: true, checkIns: null, averagePerEvent: null } } }, tab: 'attendance' }));
      const text = screen.container.textContent ?? '';
      expect(text).toContain(order.join(''));
      expect(text).not.toContain(absent);
      expect(text).not.toMatch(/fewer than|menos de/);
    } finally {
      setPlatform('ios');
    }
  });

  it('shows no reason when the attendance totals are not held', async () => {
    screen = await render(h(AnalyticsTab, { desk: { attendance: { enoughData: true, totals: { events: 10, suppressed: false, checkIns: 120, averagePerEvent: 12 } } }, tab: 'attendance' }));
    const text = screen.container.textContent ?? '';
    expect(text).toContain('Check-ins120');
    expect(text).not.toContain('Hidden');
  });
});

describe('Organization analytics > Engagement (#13809)', () => {
  it.each([
    ['en', 'Hidden', 'Hidden to protect a small group.'],
    ['es', 'Oculto', 'Oculto para proteger a un grupo pequeño.'],
  ])('explains withheld engagement aggregates without implying a named-score floor (%s)', async (language, title, reason) => {
    port.app = { memberLanguage: language };
    screen = await render(h(AnalyticsTab, { desk: { engagement: { enoughData: false, mean: null, chapters: [] } }, tab: 'engagement' }));
    expect(screen.container.textContent).toBe(`${title}${reason}`);
  });
});

describe('Organization analytics > Explorer readiness note (ledger 1831)', () => {
  it.each([
    ['en', 'With no counted activity, this staff score can still include readiness points. The worker’s own report requires recorded participation and completion of any required quarterly survey.'],
    ['es', 'Sin actividad contabilizada, esta puntuación del personal aún puede incluir puntos de preparación. El reporte de la persona trabajadora requiere participación registrada y completar cualquier encuesta trimestral obligatoria.'],
  ])('explains readiness-only scores for visible zero-participation rows and omits it for opted-out or active rows (%s)', async (language, note) => {
    port.app = { memberLanguage: language };
    const members = [
      { id: 'zero', name: 'Avery Zero', chapterName: 'River Campaign', attention: 'support', overallScore: 33, participationScore: 0, scoreHidden: false, activeCases: 0 },
      { id: 'opted-out', name: 'Blair Hidden', chapterName: 'River Campaign', attention: null, overallScore: null, participationScore: null, scoreHidden: true, activeCases: 0 },
      { id: 'opted-out-zero', name: 'Casey Hidden', chapterName: 'River Campaign', attention: 'urgent', overallScore: null, participationScore: 0, scoreHidden: true, activeCases: 1 },
      { id: 'active', name: 'Dana Active', chapterName: 'River Campaign', attention: 'steady', overallScore: 73, participationScore: 60, scoreHidden: false, activeCases: 0 },
    ];
    screen = await render(h(AnalyticsTab, { desk: { workspace: { state: 'ready', members } }, tab: 'explorer' }));
    const text = screen.container.textContent ?? '';
    expect(text).toContain(note);
    // Shown once only — for Avery Zero, not for opted-out or active rows.
    expect(text.split(note)).toHaveLength(2);
  });
});

describe('Campaign chair analytics in Spanish (#9502)', () => {
  it.each([
    ['usage', { usage: { totalViews: 80, dau: 5, wau: 13, mau: 26 } }, ['Visualizaciones · 30 días80', 'Personas activas por día5', 'Personas activas por semana13', 'Personas activas por mes26'], 'Monthly actors'],
    ['insights', { insights: { available: false } }, ['Hallazgos no disponibles', 'La analítica aún no tiene suficientes datos para hacer comparaciones.'], 'Insights unavailable'],
    ['insights', { insights: { enoughData: false } }, ['Comparación oculta por privacidad', 'Los hallazgos se ocultan hasta que se puedan comparar al menos 25 observaciones de forma segura.'], 'Comparison hidden for privacy'],
    ['insights', { insights: { enoughData: true, findings: [] } }, ['Aún no hay correlaciones fuertes', 'Ninguna relación de la organización fue lo bastante fuerte y segura para mostrarla.'], 'No strong correlations yet'],
    ['insights', { insights: { enoughData: true, findings: [{ id: 'attendance_vs_cases', title: 'Attendance and open issues', description: 'Campaigns with lower attendance also carry more open issues.', r: -0.8, n: 26 }] } }, ['Asistencia y asuntos abiertos', 'Las campañas con menor asistencia también tienen más asuntos abiertos.'], 'Campaigns with lower attendance'],
    ['heatmaps', { heatmaps: { grievance: { cells: [{}], suppressedCount: 2 }, solidarity: { cells: [{}], suppressedCount: 3 } } }, ['Casillas visibles de asuntos1', 'Casillas de asuntos ocultas por privacidad2', 'Casillas visibles de solidaridad1', 'Casillas de solidaridad ocultas por privacidad3'], 'Visible issue cells'],
    ['heatmaps', { heatmaps: { grievance: { cells: [], suppressedCount: 0 }, solidarity: { available: false } } }, ['Mapa de calor de solidaridad no disponible', 'La analítica aún no incluye resúmenes de solidaridad.'], 'Solidarity heatmap unavailable'],
    ['engagement', { engagement: { enoughData: true, mean: 75, chapters: [{}] } }, ['Participación promedio de la organización75', 'Grupos de campañas con datos publicados1'], 'Organization engagement mean'],
    ['health', {}, ['Árbol de salud no disponible', 'Los datos de trabajadores aún no están conectados a esta vista.'], 'Health tree unavailable'],
    ['health', { workspace: { state: 'ready', chapters: [] } }, ['Aún no hay datos sobre la salud de las campañas', 'Los datos sobre la salud de las campañas aparecen cuando hay registros.'], 'No campaign health yet'],
    ['health', { workspace: { state: 'ready', chapters: [{ chapterId: 'river', chapterName: 'River Campaign', health: { protected: true }, members: [{}] }, { chapterId: 'hill', chapterName: 'Hill Campaign', health: { score: 75 }, members: [{}, {}] }] } }, ['River Campaign', 'Oculto por privacidad', 'Señales de trabajadores que puedes ver: 1', 'Salud: 75', 'Señales de trabajadores que puedes ver: 2'], 'authorized worker signals'],
    ['explorer', {}, ['Explorador no disponible', 'Los datos de trabajadores aún no están conectados a esta vista.'], 'Explorer unavailable'],
    ['explorer', { workspace: { state: 'ready', members: [] } }, ['Aún no hay señales de trabajadores', 'El explorador muestra datos cuando la organización tiene trabajadores.'], 'No worker signals yet'],
    ['explorer', { workspace: { state: 'ready', members: [{ id: 'member', name: 'River worker', chapterName: 'River Campaign', attention: 'urgent', overallScore: 70, activeCases: 1 }] } }, ['River worker', 'River Campaign · Urgente', 'Puntuación: 70 · Asuntos activos: 1'], 'Score 70'],
    ['studio', {}, ['Estudio de gráficos no disponible', 'Los gráficos guardados aún no están conectados a esta vista.'], 'Charts studio unavailable'],
    ['studio', { workspace: { state: 'ready', layouts: [] } }, ['No hay diseños guardados', 'Crea diseños reutilizables en el sitio web. Los diseños guardados aparecen aquí.'], 'No saved layouts'],
    ['studio', { workspace: { state: 'ready', layouts: [{ id: 'personal', name: 'River design', scope: 'personal', spec: { chartType: 'stacked_bar' } }] } }, ['River design', 'Diseño personal · Barras apiladas'], 'stacked_bar'],
    ['chapter_charts', {}, ['Gráficos de la campaña no disponibles', 'Los gráficos guardados aún no están conectados a esta vista.'], 'Campaign charts unavailable'],
    ['chapter_charts', { workspace: { state: 'ready', chapterCharts: [] } }, ['No hay gráficos de la campaña', 'Los diseños compartidos de la campaña aparecen cuando el personal los guarda.'], 'No campaign charts'],
    ['chapter_charts', { workspace: { state: 'ready', chapterCharts: [{ id: 'chapter', name: 'River design', spec: { chartType: 'line' } }] } }, ['River design', 'Línea · diseño compartido de la campaña'], 'shared campaign layout'],
    ['attendance', { attendance: { available: false } }, ['Asistencia no disponible', 'La analítica aún no incluye resúmenes de asistencia.'], 'Attendance unavailable'],
    ['attendance', { attendance: { enoughData: false } }, ['Aún no hay datos de asistencia', 'La analítica de asistencia muestra datos cuando se registra asistencia a reuniones de la organización.'], 'No attendance yet'],
    ['attendance', { attendance: { enoughData: true, totals: { events: 10, suppressed: true } } }, ['Reuniones · 180 días10', 'Asistencias registradasOculto', 'Promedio por reuniónOculto', 'Oculto para proteger a un grupo pequeño.'], 'Average per meeting'],
  ] satisfies [Parameters<typeof AnalyticsTab>[0]['tab'], Record<string, unknown>, string[], string][])(
    'localizes %s copy (issue %#)',
    async (tab, data, expected, english) => {
      port.app = { memberLanguage: 'es' };
      screen = await render(h(AnalyticsTab, { desk: data, tab }));
      const text = screen.container.textContent ?? '';
      for (const copy of expected) expect(text).toContain(copy);
      expect(text).not.toContain(english);
    },
  );
});

describe('Organization analytics pagination', () => {
  it.each([
    ['en', 'ios', 'Previous page', 'Next page', 'Page 1 of 2', 'Page 2 of 2'],
    ['es', 'ios', 'Página anterior', 'Página siguiente', 'Página 1 de 2', 'Página 2 de 2'],
    ['es', 'android', 'Página anterior', 'Página siguiente', 'Página 1 de 2', 'Página 2 de 2'],
  ] satisfies ['en' | 'es', 'ios' | 'android', string, string, string, string][])(
    'uses %s for the controls and page announcement on %s',
    async (language, os, previous, next, firstPage, secondPage) => {
      port.app = { memberLanguage: language, dashboard: { member: { language: 'en' } } };
      setPlatform(os);
      const announce = vi.spyOn(AccessibilityInfo, os === 'ios' ? 'announceForAccessibilityWithOptions' : 'announceForAccessibility');
      try {
        const members = Array.from({ length: 26 }, (_, index) => ({
          id: String(index), name: `Worker ${index + 1}`, chapterName: 'River Campaign', activeCases: 0,
        }));
        screen = await render(h(AnalyticsTab, { desk: { workspace: { state: 'ready', members } }, tab: 'explorer' }));
        const button = (name: string) => screen!.container.querySelector<HTMLElement>(`[role="button"][aria-label="${name}"]`);
        expect(screen.container.textContent).toContain(firstPage);
        expect(screen.container.textContent).not.toContain('Worker 26');
        expect(button(previous)?.getAttribute('aria-disabled')).toBe('true');
        expect(button(next)).not.toBeNull();
        await act(async () => { button(next)?.click(); });
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

        expect(screen.container.textContent).toContain(secondPage);
        expect(screen.container.textContent).toContain('Worker 26');
        expect(button(next)?.getAttribute('aria-disabled')).toBe('true');
        expect(announce).toHaveBeenCalledExactlyOnceWith(...(os === 'ios' ? [secondPage, { queue: true }] : [secondPage]));
      } finally {
        announce.mockRestore();
        setPlatform('ios');
      }
    },
  );
});

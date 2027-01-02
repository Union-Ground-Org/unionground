// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import { resolveTheme } from '../theme/tokens';
import type { StewardPulse } from '../services/stewardPulse';

const runtime = vi.hoisted(() => ({ unfocused: false,
  app: { mode: 'authenticated', session: { user: { id: 'steward-a' } } as { access_token?: string; user: { id: string } }, organizationID: 'org-a', dashboard: { member: { chapterID: 'chapter-a' as string | null } }, sessionRestricted: false, memberLanguage: 'en' as 'en' | 'es' },
  load: vi.fn(), people: vi.fn(), preference: vi.fn(), save: vi.fn(), push: vi.fn(), opening: 'week', openingFailed: false, theme: 'union-ground',
  configuration: vi.fn(),
  groupClock: vi.fn(),
}));
vi.mock('../services/stewardPulse', () => ({ loadStewardPulse: runtime.load, loadPulsePeople: runtime.people, loadPulseScorePreference: runtime.preference, savePulseScorePreference: runtime.save }));
vi.mock('../services/supabase', () => ({ createCapturedSessionRpcClient: () => ({
  rpc: (name: string) => name === 'get_pulse_layout' ? Promise.resolve({ data: { customized: false, options: [], entries: [] }, error: null })
    : (name === 'get_group_time_zones' ? runtime.groupClock : runtime.configuration)(name),
}) }));
vi.mock('./SavedPulseCharts', () => ({ SavedChartSlot: ({ position }: { position: string }) => createElement('span', null, `Saved ${position}`),
  useSavedPulseCharts: () => null, useSavedPulseChartsStatus: () => 'ready' }));
vi.mock('./PulseOpeningPreference', () => ({ usePulseOpening: () => ({ value: { opening: runtime.opening }, failed: runtime.openingFailed }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => runtime.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', runtime.theme === 'union-ground-dark') }));
vi.mock('../lib/chrome', () => ({ screenBottomInset: () => 0, useNativeTabContentInset: () => 24 }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: ({ children }: { children?: unknown }) => children, useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('expo-router', async () => {
  const react = await import('react');
  return { useRouter: () => ({ push: runtime.push }), useFocusEffect: (callback: () => (() => void) | void) => react.useEffect(() => (runtime.unfocused ? undefined : callback()), [callback]) };
});
vi.mock('react-native', async () => {
  const { createElement: h } = await import('react');
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  return {
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
    View: text, Text: text, ScrollView: text,
    Modal: ({ visible, children }: { visible: boolean; children?: ReactNode }) => visible ? h('div', { role: 'dialog' }, children) : null,
    Pressable: ({ children, onPress, accessibilityLabel, accessibilityRole, accessibilityState }: { children?: ReactNode; onPress?: () => void; accessibilityLabel?: string; accessibilityRole?: string; accessibilityState?: { checked?: boolean } }) => h('button', { onClick: onPress, 'aria-label': accessibilityLabel, ...(accessibilityRole === 'radio' ? { role: 'radio', 'aria-checked': accessibilityState?.checked } : {}) }, children),
    // #12839: SwitchControl draws the native Switch with no handler; a click reaches its Pressable.
    Switch: ({ value, disabled, onValueChange, accessibilityLabel }: { value: boolean; disabled: boolean; onValueChange?: (next: boolean) => void; accessibilityLabel?: string }) => h('input', { type: 'checkbox', checked: value, disabled, 'aria-label': accessibilityLabel, onChange: () => onValueChange?.(!value) }),
    Platform: { OS: 'ios' },
    StyleSheet: { create: <T,>(value: T) => value, hairlineWidth: 1 }, useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  };
});
vi.mock('react-native-svg', async () => {
  const { createElement: h } = await import('react');
  const graphic = ({ children }: { children?: ReactNode }) => h('svg', null, children);
  return { default: graphic, Line: () => null, Path: () => null, Rect: () => null, Text: () => null };
});
vi.mock('../components/ui', async () => {
  const { createElement: h } = await import('react');
  const text = ({ children }: { children?: ReactNode }) => h('div', null, children);
  return {
    Body: text, Heading: text, Card: text, StatusPill: ({ label }: { label: string }) => h('span', { 'data-pill': 'status' }, label),
    Screen: ({ children, onRefresh }: { children?: ReactNode; onRefresh?: () => void }) =>
      h('div', null, onRefresh ? h('button', { onClick: onRefresh }, 'Pull to refresh') : null, children),
    Button: ({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) => h('button', { onClick: onPress, disabled }, label),
    StateMessage: ({ title, body, action, loading }: { title: string; body: string; action?: ReactNode; loading?: boolean }) => h('div', loading ? { 'data-loading': 'true' } : null, title, body, action),
  };
});

import StewardPulseScreen from './StewardPulseScreen';
import { PulseScorePrivacyCard } from './PulseScorePrivacyCard';

let root: Root;
let host: HTMLDivElement;
const now = new Date('2026-10-31T18:40:00-04:00');
function result(overrides: Partial<StewardPulse> = {}): StewardPulse {
  return {
    updatedAt: now, casesTruncated: false, deadlinesAvailable: true,
    cases: [{ id: 'c1', reference: 'GR-1', title: 'Schedule issue', deadline: '2026-11-01', status: 'active' }], deadlines: [],
    cards: [{ id: 'cases', title: 'Your caseload', category: 'cases', period: 'Today', countedFrom: 'Assigned issue records.', notCounted: 'Other committee members are excluded.', rows: [{ label: 'Active', value: 2 }, { label: 'Resolved', value: 1 }] }, { id: 'requests', title: 'Worker requests', category: 'chapter', period: 'Today', countedFrom: 'Desk KPIs.', notCounted: 'Closed requests excluded.', rows: [{ label: 'Requests', value: 3 }] }],
    ...overrides,
  };
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }
async function render(node = createElement(StewardPulseScreen)) { await act(async () => { root.render(node); }); }
async function click(label: string) {
  const button = Array.from(host.querySelectorAll('button')).find((item) => item.getAttribute('aria-label') === label || item.textContent === label);
  expect(button, label).toBeTruthy(); await act(async () => { button!.click(); });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  runtime.app.dashboard.member.chapterID = 'chapter-a';
  runtime.app.memberLanguage = 'en'; runtime.opening = 'week'; runtime.openingFailed = false; runtime.theme = 'union-ground';
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  runtime.app.mode = 'authenticated'; runtime.app.session = { user: { id: 'steward-a' } }; runtime.app.sessionRestricted = false;
  runtime.groupClock.mockReset().mockResolvedValue({ data: { released: false }, error: null });
  runtime.load.mockReset().mockResolvedValue(result()); runtime.people.mockReset().mockImplementation(async (level: string) => ({ level, floor: 25, members: level === 'steward' ? [{ id: 'm', name: 'Fictional worker', score: null, scoreHidden: true, lastActivity: null }] : [], groups: level === 'steward' ? [] : [{ id: 'chapter-a', name: 'Fictional campaign', count: null, score: null, withheld: true }] }));
  runtime.preference.mockReset().mockResolvedValue(true); runtime.save.mockReset().mockImplementation(async (_id: string, value: boolean) => value); runtime.push.mockReset();
  runtime.configuration.mockReset().mockResolvedValue({
    data: { organizationId: 'org-a', labelOverrides: { 'term.chapter': 'local assembly' } },
    error: null,
  });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });

describe('native committee member Pulse interactions', () => {
  it('uses the organization term for the scope, chart filter and People without rewriting group names', async () => {
    Object.assign(runtime.app.session, { access_token: 'steward-pulse-term' });
    await render();
    expect(runtime.configuration).toHaveBeenCalledExactlyOnceWith('get_member_organization_configuration');
    expect(host.textContent).toContain('Committee · your local assembly');
    const pills = host.querySelectorAll<HTMLButtonElement>('[role="radio"][aria-label="Local assembly"]');
    expect([...pills].map(pill => pill.textContent)).toEqual(['Local assembly', 'Local assembly']);
    await act(async () => { pills[1]!.click(); });
    expect(runtime.people).toHaveBeenLastCalledWith('chapter', expect.any(AbortSignal));
    expect(host.textContent).toContain('No names are shown at local assembly or organization level.');
    expect(host.textContent).toContain('Fictional campaign');
    runtime.app.sessionRestricted = true;
    await render();
    expect(host.textContent).not.toContain('local assembly');
    expect(runtime.configuration).toHaveBeenCalledTimes(1);
  });

  it('keeps the Spanish scope and filter without reading the English override', async () => {
    Object.assign(runtime.app.session, { access_token: 'steward-pulse-spanish' });
    runtime.app.memberLanguage = 'es';
    await render();
    expect(host.textContent).toContain('Comité · tu campaña');
    expect(host.querySelectorAll('[role="radio"][aria-label="Campaña"]')).toHaveLength(2);
    expect(runtime.configuration).not.toHaveBeenCalled();
  });

  // A real frame is never hidden. With mixed frames nothing moves to
  // the top and each card keeps its own line.
  it('keeps each card its own time frame when the cards do not share one', async () => {
    const [caseload, requests] = result().cards;
    runtime.load.mockResolvedValue(result({ cards: [caseload!, { ...requests!, id: 'ulp', title: 'Your own issue deadlines', period: 'Current filing windows' }] }));
    await render();
    const cards = Array.from(host.querySelectorAll('button')).filter((button) => /Expand chart|Expand details/.test(button.getAttribute('aria-label') ?? ''));
    expect(cards.map((button) => button.textContent ?? '').some((text) => text.includes('Your caseloadToday'))).toBe(true);
    expect(cards.map((button) => button.textContent ?? '').some((text) => text.includes('Your own issue deadlinesCurrent filing windows'))).toBe(true);
    expect(Array.from(host.querySelectorAll('*')).filter((element) => element.children.length === 0 && element.textContent === 'Today')).toHaveLength(1);
  });

  it.each<[NativeLanguage, string, string, string, string]>([
    ['en', 'Your caseload', 'Today', 'Expand chart', 'Close chart'],
    ['es', 'Tus asuntos asignados', 'Hoy', 'Ampliar gráfico', 'Cerrar gráfico'],
  ])('shows and announces the caseload title and period in %s', async (language, title, period, expand, close) => {
    runtime.app.memberLanguage = language;
    await render();
    const name = `${title}. ${expand}`;
    const card = Array.from(host.querySelectorAll('button')).find((button) => button.getAttribute('aria-label') === name);
    // Both cards say Today, so the frame shows once under the
    // Pulse title and leaves the cards.
    expect(card?.textContent).toContain(title);
    expect(card?.textContent).not.toContain(period);
    expect(Array.from(host.querySelectorAll('*')).filter((element) => element.children.length === 0 && element.textContent === period)).toHaveLength(1);
    await click(name);
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain(`${period}${title}`);
    await click(close);
  });

  it.each<[NativeLanguage, string, string, string, string, string, string]>([
    ['en', 'chapter', 'Workload signals. Expand chart',
      'Committee workload intelligence; the latest recorded weekly category averages.',
      'These are workload reports, not worker engagement scores or product analytics. Missing weeks are never filled in.',
      'The existing server floor of 25 people per week and at least two eligible weeks stays in force.', 'Table view'],
    ['es', 'Campaña', 'Indicadores de carga de trabajo. Ampliar gráfico',
      'Datos de carga de trabajo de miembros del comité: los promedios semanales más recientes registrados por categoría.',
      'Son informes de carga de trabajo, no puntuaciones de participación ni datos de uso de la aplicación. No se rellenan las semanas sin datos.',
      'Se mantiene el mínimo de 25 personas por semana y de dos semanas con datos suficientes.', 'Ver tabla'],
  ])('shows the workload chart explanations in %s', async (language, filter, chartName, counted, excluded, privacy, table) => {
    runtime.app.memberLanguage = language;
    runtime.load.mockResolvedValue(result({ cards: [{
      id: 'workload', title: 'Workload signals', category: 'chapter', period: '12 weeks · latest eligible week · average per person',
      countedFrom: 'Committee workload intelligence; the latest recorded weekly category averages.',
      notCounted: 'These are workload reports, not worker engagement scores or product analytics. Missing weeks are never filled in.',
      privacy: 'The existing server floor of 25 people per week and at least two eligible weeks stays in force.',
      rows: [{ label: 'Priority work', value: 12 }, { label: 'Pending work', value: 3 }],
    }] }));
    await render();
    await click(filter);
    await click(chartName);
    const detail = () => host.querySelector('[role="dialog"]')?.textContent;
    expect.soft(detail()).toContain(counted);
    expect.soft(detail()).toContain(excluded);
    expect.soft(detail()).toContain(privacy);
    await click(table);
    expect(detail()).toContain('12');
  });

  it.each<[NativeLanguage, string, string, string, boolean]>([
    ['en', 'Meeting quorum', 'Expand chart', 'Choose a campaign to see its meeting quorum.', false],
    ['es', 'Cuórum de las reuniones', 'Ampliar gráfico', 'Elige una campaña para ver el cuórum de sus reuniones.', false],
    ['en', 'Meeting quorum', 'Expand chart', 'Choose a local assembly to see its meeting quorum.', true],
  ])('explains why quorum needs a campaign in %s on the card and in its detail', async (language, title, expand, message, renamed) => {
    runtime.app.memberLanguage = language;
    runtime.app.dashboard.member.chapterID = null;
    if (renamed) Object.assign(runtime.app.session, { access_token: 'steward-pulse-quorum' });
    runtime.load.mockResolvedValue(result({ cards: [{
      ...result().cards[0]!, id: 'quorum', title: 'Meeting quorum',
      category: 'meetings', rows: [], unavailable: false, message: 'Choose a campaign to see its meeting quorum.',
    }] }));
    await render();
    expect(runtime.load).toHaveBeenCalledWith('steward-a', null, expect.any(AbortSignal));
    expect(host.textContent).toContain(message);
    if (renamed) expect(host.textContent).toContain('Committee · your local assembly scope');
    await click(`${title}. ${expand}`);
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain(message);
  });

  it('uses Spanish for the update, deadline, filters, and People scores', async () => {
    runtime.app.memberLanguage = 'es';
    await render();
    expect.soft(host.textContent).toContain('Actualizado:');
    expect.soft(host.textContent).toContain('1 nov 2026');
    expect.soft(host.textContent).toContain('Fecha límite del asunto');
    expect.soft(host.textContent).toContain('Personas');
    // One row of five bands inside the People card, each with its range.
    expect.soft(host.textContent).toContain('Crítico0–24');
    expect.soft(host.textContent).not.toContain('Crítico 0–24 · ');
    expect.soft(host.textContent).toContain('Puntuación oculta');
    expect.soft(host.querySelector('[role="radio"][aria-label="Asuntos"]')?.textContent).toBe('Asuntos');
    expect.soft(host.textContent).toContain('Abrir GR-1');
  });

  it('shows loading and retry states in Spanish', async () => {
    runtime.app.memberLanguage = 'es';
    const pending = deferred<StewardPulse>();
    runtime.load.mockReturnValueOnce(pending.promise);
    await render();
    expect.soft(host.textContent).toContain('Cargando tus cifras');
    runtime.people.mockRejectedValueOnce(new Error('unavailable'));
    await act(async () => pending.resolve(result()));
    expect.soft(host.textContent).toContain('No se pudo cargar la lista de personas');
  });

  // #12782 (audit android-coordinator-020): until the screen is focused and its
  // read starts, the Pulse said nothing at all under its title.
  it('says the committee member Pulse is loading, never a blank page, before its read starts', async () => {
    runtime.unfocused = true;
    try {
      await render();
      expect(runtime.load).not.toHaveBeenCalled();
      expect(host.textContent).toContain('Loading your figures');
      // #12805 (ios-coordinator-198): the shared loading form with skeleton cards, not a bare line.
      expect(host.querySelector('[data-loading="true"]')?.textContent).toContain('Your charts appear here once the figures arrive.');
    } finally { runtime.unfocused = false; }
  });

  it('offers Try again after an unanswered read, ignores its late reply, and recovers', async () => {
    vi.useFakeTimers();
    const late = deferred<StewardPulse>();
    runtime.load.mockReturnValueOnce(late.promise);
    await render();
    expect(host.textContent).toContain('Loading your figures');
    expect(runtime.load).toHaveBeenCalledWith('steward-a', 'chapter-a', expect.any(AbortSignal));
    expect((runtime.load.mock.calls[0]![2] as AbortSignal).aborted).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    expect(host.textContent).not.toContain('Loading your figures');
    expect(host.textContent).toContain('Pulse could not load');
    // #8769: the abandoned read is stopped once its deadline passes.
    expect((runtime.load.mock.calls[0]![2] as AbortSignal).aborted).toBe(true);
    await act(async () => late.resolve(result({ cases: [{ ...result().cases[0]!, title: 'Expired reply' }] })));
    expect(host.textContent).not.toContain('Expired reply');
    await click('Try again');
    expect(host.textContent).toContain('Your caseload');
    expect(host.textContent).not.toContain('Pulse could not load');
  });
  it('bounds People separately and offers Retry People without dropping the loaded Pulse', async () => {
    vi.useFakeTimers();
    const late = deferred<unknown>(); runtime.people.mockReturnValueOnce(late.promise);
    await render();
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    expect(host.textContent).toContain('Your caseload');
    expect(host.textContent).toContain('People could not load');
    await click('Retry People');
    await act(async () => late.resolve({ level: 'steward', members: [{ id: 'late', name: 'Expired person' }], groups: [] }));
    expect(host.textContent).toContain('Fictional worker');
    expect(host.textContent).not.toContain('Expired person');
  });
  it.each(['union-ground', 'union-ground-dark'])('honors Charts first and lets the committee member show and hide This week in %s', async theme => {
    runtime.theme = theme; runtime.opening = 'charts';
    await render();
    expect(host.textContent).toContain('Your caseload'); expect(host.textContent).not.toContain('Schedule issue');
    await click('Show This week'); expect(host.textContent).toContain('Schedule issue');
    await click('Hide This week'); expect(host.textContent).not.toContain('Schedule issue');
  });
  it('falls back to This week when its saved opening choice cannot be verified', async () => {
    runtime.opening = 'charts'; runtime.openingFailed = true; await render();
    expect(host.textContent).toContain('Your opening choice could not be checked');
    expect(host.textContent).toContain('Schedule issue');
  });
  it('marks a This week deadline that has already passed as Overdue, and a coming one not at all', async () => {
    // Record 12808 (android-steward-375): a missed arbitration deadline led the page in neutral text.
    runtime.load.mockResolvedValue(result({ cases: [{ id: 'c1', reference: 'GR-1', title: 'Arbitration', deadline: '2026-10-29', status: 'active' }] }));
    await render();
    expect(host.querySelector('[data-pill="status"]')?.textContent).toBe('Overdue');
    await act(async () => { root.unmount(); }); root = createRoot(host);
    runtime.load.mockResolvedValue(result());
    await render();
    expect(host.textContent).toContain('Schedule issue');
    expect(host.querySelector('[data-pill="status"]')).toBeNull();
  });
  it('renders a response deadline on the previous Eastern date with its time', async () => {
    runtime.load.mockResolvedValue(result({
      cases: [{ id: 'c1', reference: 'GR-1', title: 'Response due', deadline: null, status: 'active' }],
      deadlines: [{ caseID: 'c1', label: 'Step response', dueAt: '2026-11-01T02:00:00+00:00' }],
    }));
    await render();
    expect(host.textContent).toContain('Step response · Oct 31, 2026, 10:00 PM EDT');
  });
  it.each<[NativeLanguage, string, string]>([
    ['en', 'Updated Nov 1, 2026, 4:25 AM GMT+5:45', 'Nov 1, 2026, 7:45 AM GMT+5:45 · Oct 31, 2026, 7:00 PM PDT'],
    ['es', 'Actualizado: 1 nov 2026, 4:25 a. m. GMT+5:45', '1 nov 2026, 7:45 a. m. GMT+5:45 · 31 oct 2026, 7:00 p. m. PDT'],
  ])('shows the unit clock and the stored deadline clock in %s', async (language, updated, deadline) => {
    runtime.app.memberLanguage = language;
    runtime.app.session.access_token = 'steward-pulse-test';
    runtime.groupClock.mockResolvedValue({ data: {
      released: true, organization: { timeZone: 'America/New_York' },
      chapters: [{ chapterId: 'chapter-a', timeZone: 'America/Chicago' }],
      memberClock: { chapterId: 'chapter-a', timeZone: 'Asia/Kathmandu' },
    }, error: null });
    const step = { caseID: 'c1', label: 'Step response', dueAt: '2026-11-01T02:00:00Z', timeZone: 'America/Los_Angeles' };
    runtime.load.mockResolvedValue(result({ deadlines: [step] }));
    await render();
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(host.textContent).toContain(updated);
    expect(host.textContent).toContain(`Step response · ${deadline}`);
  });
  it('retries a failed clock read when the committee member refreshes Pulse', async () => {
    runtime.app.session.access_token = 'steward-pulse-test';
    runtime.groupClock.mockResolvedValueOnce({ data: null, error: { message: 'Clock read unavailable' } })
      .mockResolvedValueOnce({ data: { released: true, organization: { timeZone: 'America/Los_Angeles' } }, error: null })
      .mockResolvedValue({ data: null, error: { message: 'Clock read unavailable' } });
    await render();
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(host.textContent).toContain('Updated Oct 31, 2026, 6:40 PM EDT');
    await click('Pull to refresh');
    expect(host.textContent).toContain('Updated Oct 31, 2026, 3:40 PM PDT');
    await click('Pull to refresh');
    expect(host.textContent).toContain('Updated Oct 31, 2026, 3:40 PM PDT');
  });
  it('loads live cards, expands the same figures and source, switches table view, filters, and opens the ranked issue', async () => {
    await render();
    expect(host.textContent).toContain('Updated Oct 31, 2026, 6:40 PM EDT'); expect(host.textContent).toContain('Schedule issue'); expect(host.textContent).toContain('Score hidden');
    expect(host.textContent!.indexOf('Saved pinned')).toBeLessThan(host.textContent!.lastIndexOf('This week'));
    expect(host.textContent).toContain('Saved catalogue');
    await click('Open GR-1'); expect(runtime.push).toHaveBeenCalledWith('/issue/c1');
    // The shared Mock A frame (#8926): a non-period breakdown keeps its labelled figures on the card.
    const caseload = host.querySelector('[aria-label="Your caseload. Expand chart"]');
    expect(caseload?.textContent).toContain('Active2'); expect(caseload?.textContent).toContain('Tap to expand ›');
    await click('Your caseload. Expand chart');
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain('Other committee members are excluded.');
    await click('Table view'); expect(host.querySelector('[role="dialog"]')?.textContent).toContain('Active2');
    await click('Chart view'); await click('Close chart'); expect(host.querySelector('[role="dialog"]')).toBeNull();
    await click('cases'); expect(host.textContent).not.toContain('Worker requests');
    await click('all'); expect(host.textContent).toContain('Worker requests');
    await click('chapter'); expect(host.textContent).toContain('Worker requests');
  });
  it('never calls a failed deadline read caught up and provides the real Issue work route', async () => {
    runtime.load.mockResolvedValue(result({ deadlinesAvailable: false })); await render();
    expect(host.textContent).toContain('Some deadlines could not be checked'); expect(host.textContent).not.toContain('No recorded issue deadline');
    await click('Open the Committee desk'); expect(runtime.push).toHaveBeenCalledWith('/feature/steward');
  });
  it('shows the caught-up and read-failure states honestly, with a working retry', async () => {
    runtime.load.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(result({ cases: [] })); await render();
    expect(host.textContent).toContain('Pulse could not load'); await click('Try again');
    expect(host.textContent).toContain('No recorded issue deadline');
  });
  it('clears personal rows immediately when moving to aggregates, including a failed or slow read', async () => {
    await render(); const wait = deferred<unknown>(); runtime.people.mockReturnValueOnce(wait.promise);
    await click('chapter'); // chart category, not People level; select the last chapter radio below
    const chapters = host.querySelectorAll('button[aria-label="chapter"]');
    await act(async () => { (chapters[chapters.length - 1] as HTMLButtonElement).click(); });
    expect(host.textContent).not.toContain('Fictional worker'); expect(host.textContent).toContain('Loading People');
    await act(async () => wait.resolve({ level: 'chapter', floor: 25, members: [], groups: [{ id: 'g', name: 'Protected group', count: null, score: null, withheld: true }] }));
    expect(host.textContent).toContain('Withheld · group too small to share safely');
    runtime.people.mockRejectedValueOnce(new Error('offline')); await click('local'); expect(host.textContent).toContain('People could not load');
    await click('Retry People'); expect(host.textContent).toContain('Fictional campaign');
  });
  it.each([25, 50])('explains private groups and scores without guessing their size at a server floor of %i', async floor => {
    runtime.people.mockImplementation(async (level: string) => ({ level, floor, members: [], groups: level === 'steward' ? [] : [
      { id: 'private-group', name: 'Protected campaign', count: null, score: null, withheld: true },
      { id: 'private-score', name: 'Score-protected campaign', count: 60, score: null, withheld: false },
      { id: 'visible', name: 'Visible campaign', count: 60, score: 72, withheld: false },
    ] }));
    await render(); await click('local');
    expect(host.textContent).toContain('Withheld · group too small to share safely');
    expect(host.textContent).toContain('Score withheld · not enough visible scores to share safely');
    expect(host.textContent).toContain("Groups that do not meet the organization's privacy minimum are withheld.");
    expect(host.textContent).toContain('60 workers');
    expect(host.textContent).toContain('72 · Healthy');
    expect(host.textContent).not.toMatch(/fewer than ten|under ten|null workers/);
  });
  it('drops old requests and sheets on an account switch, and never reads the backend before the session settles', async () => {
    const wait = deferred<StewardPulse>(); runtime.load.mockReturnValueOnce(wait.promise); await render();
    runtime.app.session = { user: { id: 'steward-b' } }; await render();
    await act(async () => wait.resolve(result({ cards: [{ ...result().cards[0]!, title: 'Wrong account secret' }] })));
    expect(host.textContent).not.toContain('Wrong account secret');
    runtime.app.mode = 'booting'; runtime.load.mockClear(); runtime.people.mockClear(); await render();
    expect(runtime.load).not.toHaveBeenCalled(); expect(runtime.people).not.toHaveBeenCalled();
  });
  it('labels visible score bands and activity, paginates the roster, and keeps unavailable card values out of the sheet', async () => {
    runtime.people.mockResolvedValue({ level: 'steward', floor: 25, groups: [], members: Array.from({ length: 26 }, (_, index) => ({ id: String(index), name: `Person ${index}`, score: index === 0 ? 99 : null, scoreHidden: false, lastActivity: index === 0 ? '2026-10-30T12:00:00-04:00' : null })) });
    runtime.load.mockResolvedValue(result({ cards: [{ ...result().cards[0]!, unavailable: true, privacy: 'Protected figures', rows: [{ label: 'Do not reveal', value: 999 }] }] }));
    await render(); expect(host.textContent).toContain('99 · Excellent'); expect(host.textContent).toContain('Last activity Oct 30, 2026');
    expect(host.textContent).toContain('Not enough activity'); expect(host.textContent).not.toContain('Do not reveal');
    await click('Next workers'); expect(host.textContent).toContain('Person 25'); expect(host.textContent).not.toContain('Person 0');
    await click('Previous workers'); expect(host.textContent).toContain('Person 0');
    await click('Your caseload. Expand chart');
    // An unavailable card has no figures to tabulate, so its sheet offers no table.
    expect(Array.from(host.querySelectorAll('[role="dialog"] button')).map((button) => button.textContent)).not.toContain('Table view');
    expect(host.querySelector('[role="dialog"]')?.textContent).not.toContain('Do not reveal'); expect(host.textContent).toContain('Protected figures');
  });
});

describe('native Pulse score privacy setting', () => {
  it.each<NativeLanguage>(['en', 'es'])('uses the selected audience and issue explanation in %s', async (language: NativeLanguage) => {
    runtime.app.memberLanguage = language;
    await render(createElement(PulseScorePrivacyCard));
    expect(host.textContent).toContain(language === 'en' ? 'Share my score with the committee' : 'Compartir mi puntuación con el comité');
    expect(host.textContent).toContain(language === 'en' ? '25 or fewer active workers' : '25 trabajadores activos o menos');
    expect(host.textContent).toContain(language === 'en' ? 'comes from the issue, not your score' : 'proviene del asunto, no de tu puntuación');
  });
  it('explains the setting, loading, and retry in a Spanish session', async () => {
    runtime.app.memberLanguage = 'es';
    const pending = deferred<boolean>();
    runtime.preference.mockReturnValueOnce(pending.promise);
    await render(createElement(PulseScorePrivacyCard));
    expect.soft(host.textContent).toContain('Privacidad de Pulso');
    expect.soft(host.textContent).toContain('Desactivarlo oculta tu puntuación');
    expect.soft(host.textContent).toContain('Cargando tu preferencia guardada…');
    expect(host.querySelector('input')?.disabled).toBe(true);

    await act(async () => pending.resolve(true));
    runtime.save.mockRejectedValueOnce(new Error('offline'));
    await act(async () => host.querySelector('input')?.click());
    expect(host.querySelector('input')?.checked).toBe(true);
    expect.soft(host.textContent).toContain('No se pudo guardar tu preferencia. Tu opción guardada no cambió.');
    expect.soft(host.textContent).toContain('Volver a intentar con la preferencia de puntuación');
  });

  it('distinguishes a Spanish read error from a save error and lets the worker retry', async () => {
    runtime.app.memberLanguage = 'es';
    runtime.preference.mockRejectedValueOnce(new Error('offline'));
    await render(createElement(PulseScorePrivacyCard));
    expect.soft(host.textContent).toContain('No se pudo cargar tu preferencia. Tu opción guardada no cambió.');
    expect(host.querySelector('input')?.disabled).toBe(true);
    await click('Volver a intentar con la preferencia de puntuación');
    expect(host.querySelector('input')?.disabled).toBe(false);
  });

  it('loads the account setting, saves a hide, and keeps the previous choice on a failed save', async () => {
    await render(createElement(PulseScorePrivacyCard));
    const toggle = () => host.querySelector('input')!;
    expect(toggle().checked).toBe(true); await act(async () => toggle().click()); expect(runtime.save).toHaveBeenCalledWith('steward-a', false); expect(toggle().checked).toBe(false);
    runtime.save.mockRejectedValueOnce(new Error('offline')); await act(async () => toggle().click());
    expect(toggle().checked).toBe(false); expect(host.textContent).toContain('could not be saved');
    await click('Retry score preference'); expect(toggle().checked).toBe(true);
  });
  it('disables a loading or failed preference and retries without guessing, while preview stays local', async () => {
    runtime.preference.mockRejectedValueOnce(new Error('offline')); await render(createElement(PulseScorePrivacyCard));
    expect(host.querySelector('input')?.disabled).toBe(true); expect(host.textContent).toContain('could not be loaded');
    await click('Retry score preference'); expect(host.querySelector('input')?.disabled).toBe(false);
    runtime.app.mode = 'preview'; runtime.preference.mockClear(); runtime.save.mockClear(); await render(createElement(PulseScorePrivacyCard));
    await act(async () => host.querySelector('input')!.click()); expect(host.querySelector('input')?.checked).toBe(false);
    expect(runtime.preference).not.toHaveBeenCalled(); expect(runtime.save).not.toHaveBeenCalled();
    runtime.app.sessionRestricted = true; await render(createElement(PulseScorePrivacyCard)); expect(host.querySelector('input')).toBeNull();
  });
});

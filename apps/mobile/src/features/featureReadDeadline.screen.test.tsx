// @vitest-environment jsdom
import type { usePreventRemove } from 'expo-router/react-navigation';
import type { AlertButton } from 'react-native';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedElements, getExposed, Platform, press, render, setPlatform, Text as StandInText, type Rendered } from '../testing/reactNativeStandIn';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import type { OfficerRemovalDetail } from '../lib/governanceShared';
import { liveRegionOf } from '../testing/liveRegion';
import type { LivedInWorkload } from '../services/livedIn';
import type { classifyQuarterlyGate } from '../lib/memberSurveysShared';
import palette from '../theme/palette.json';

// Exercise the shipped screens and their load effects, not source text.
// Native hosts and network ports are fixtures; the deadline load
// hook remain real. No write is timed out or retried by this change.
const port = vi.hoisted(() => ({
  ballots: vi.fn<() => Promise<unknown>>(), ballotTally: vi.fn<(name: string, params: { p_ballot_id: string }) => Promise<{ data: unknown; error: unknown }>>(),
  removalDetails: vi.fn<() => Promise<Map<string, OfficerRemovalDetail>>>(),
  rewards: vi.fn(), workload: vi.fn<() => Promise<LivedInWorkload>>(), events: vi.fn(), directory: vi.fn(),
  chapterLabel: vi.fn<(active: boolean) => string | undefined>(),
  surveyGate: vi.fn<() => Promise<ReturnType<typeof classifyQuarterlyGate>>>(),
  campaigns: vi.fn(), orgs: vi.fn(), context: vi.fn(),
  ballotAlert: vi.fn<(title: string, message?: string, buttons?: AlertButton[]) => void>(),
  confirmCast: vi.fn<() => void>(),
  submitBallot: vi.fn<() => Promise<string>>(),
  showBallotGuide: false,
  routerPush: vi.fn<(href: string) => void>(),
  api: null as unknown,
  app: {
    mode: 'authenticated', session: { user: { id: 'member-a' } }, memberLanguage: 'en',
    organizationID: 'org-a', dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' } },
    sampleHat: null as 'member' | null,
    regionalFormats: null as { country: string } | null,
    authorizedRoles: ['member'], chapterRoles: ['member'], organizationRoles: [], staffRoleChoices: [],
    chapterMemberships: [{ chapterID: 'chapter-a', selected: true }],
    captureAuthenticatedSessionGuard: () => () => true,
  },
}));
type RemoveCallback = Parameters<typeof usePreventRemove>[1];
const pageBack = vi.hoisted(() => ({
  back: vi.fn(),
  dispatch: vi.fn(),
  hardware: null as (() => boolean) | null,
  beforeRemove: null as RemoveCallback | null,
}));
vi.mock('react-native', async () => ({
  ...await import('../testing/reactNativeStandIn'),
  // Marks the text that shrinks to fit its line, which jsdom cannot measure.
  Text: (props: Parameters<typeof StandInText>[0] & { adjustsFontSizeToFit?: boolean }) =>
    h(StandInText, props.adjustsFontSizeToFit ? { ...props, testID: 'fitted-text' } : props),
  Alert: { alert: port.ballotAlert },
  BackHandler: { addEventListener: (_event: string, callback: () => boolean) => {
    pageBack.hardware = callback;
    return { remove: () => { if (pageBack.hardware === callback) pageBack.hardware = null; } };
  } },
}));
// The form signature pad (#8699) on the live Forms screen draws with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Polyline: () => null }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, StateMessage: ({ title, body, action, loading }: { title: string; body?: string; action?: ReactNode; loading?: boolean }) => h('section', loading ? { 'data-testid': 'loading-state' } : null, title, body, action) };
});
vi.mock('expo-router', () => ({ router: { push: port.routerPush }, useIsFocused: () => true, useNavigation: () => ({ dispatch: pageBack.dispatch }), useRouter: () => ({ push: vi.fn(), dismissTo: vi.fn(), canGoBack: () => true, back: pageBack.back }), Redirect: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
// Ledger 142: mocks of phone modules keep the module's real exports and
// replace only what the test drives, so the next export a screen starts using
// does not break this file. The supabase, calendar export, haptics, analytics
// and observability ports stay whole stand-ins: their real modules load native
// modules the React Native stand-in does not provide. So does
// mi1AnalyticsShared: its real module reaches a root package the Mobile
// application check does not install.
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => ({}), session?.user?.id ?? 'member-a'),
  getSupabaseClient: () => ({
    rpc: (name: string, args: { p_ballot_id: string }) => {
      if (name !== 'get_ballot_tally') throw new Error(`Unexpected RPC ${name}`);
      return port.ballotTally(name, args);
    },
  }),
  loadMobileBallots: port.ballots,
  submitMobileBallotVote: port.submitBallot,
}));
vi.mock('../services/governance', async (original) => ({ ...(await original() as typeof import('../services/governance')), loadMobileOfficerRemovalDetails: port.removalDetails }));
vi.mock('../services/livedIn', async (original) => ({
  ...(await original() as typeof import('../services/livedIn')),
  loadMobileEventsHistory: port.events, loadMobileRewardsHistory: port.rewards, loadMobileWorkloadHistory: port.workload,
}));
vi.mock('../services/memberSwitches', async (original) => ({
  ...(await original() as typeof import('../services/memberSwitches')), useMemberChapterLabel: port.chapterLabel,
}));
vi.mock('../services/nativeCalendarExport', () => ({ isCalendarExportAvailable: () => false }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../services/analyticsPreference', () => ({ gatePageViewRecorder: (fn: unknown) => fn, useProductAnalyticsEnabled: () => false }));
vi.mock('../services/observability', () => ({ captureNativeScreen: vi.fn() }));
vi.mock('../services/ssoRelease', () => ({ useSsoReleased: () => false }));
// One stable queue, as the real hook returns, recording what VoiceOver is given.
const queued = vi.hoisted(() => {
  const state = { messages: [] as string[], announce: (message: string) => { state.messages.push(message); return () => {}; } };
  return state;
});
vi.mock('../lib/announce', async (original) => ({ ...(await original() as typeof import('../lib/announce')), queueAccessibilityAnnouncement: vi.fn(), useAccessibilityAnnouncementQueue: () => queued.announce }));
vi.mock('expo-router/react-navigation', async () => {
  const { useEffect } = await import('react');
  return { usePreventRemove: (active: boolean, callback: RemoveCallback) => {
    useEffect(() => {
      pageBack.beforeRemove = active ? callback : null;
      return () => { if (pageBack.beforeRemove === callback) pageBack.beforeRemove = null; };
    }, [active, callback]);
  } };
});
vi.mock('../lib/useFeaturePageView', async (original) => ({ ...(await original() as typeof import('../lib/useFeaturePageView')), useFeaturePageView: () => {} }));
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
vi.mock('../lib/connectedWorkflows', async (original) => ({ ...(await original() as typeof import('../lib/connectedWorkflows')), connectedWorkflowApi: () => ({ context: port.context }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../components/TopChrome', () => ({
  FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children),
  withAlpha: (hex: string) => hex,
}));
vi.mock('../components/SupportLink', () => ({ SupportLink: () => null }));
vi.mock('../data/useChannels', () => ({}));
vi.mock('../components/AskCompassButton', () => ({}));
vi.mock('../components/TransactionalAction', () => ({
  TransactionalButton: ({ label, action, disabled }: { label: string; action: { perform: () => void }; disabled: boolean }) =>
    h('button', { type: 'button', disabled, onClick: action.perform }, label),
  TransactionalReveal: ({ children }: { children: ReactNode }) => children,
  useTransactionalAction: (action: () => Promise<void>) => ({
    done: false, perform: port.showBallotGuide ? () => { action().catch(() => {}); } : port.confirmCast,
  }),
}));
// The public chapter cards end in the shared chevron (#12816); here it only passes its rows through.
vi.mock('../components/CaseRowPressable', () => ({ CaseRowOpens: ({ children }: { children?: ReactNode }) => children }));
vi.mock('../components/PressableScale', () => ({}));
vi.mock('../components/ChapterVerificationControls', () => ({}));
vi.mock('../components/NumberFlow', () => ({}));
vi.mock('../components/StaffRolePicker', () => ({}));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../components/AttachmentPanel', () => ({}));
vi.mock('../services/memberSurveys', async (original) => ({
  ...(await original() as typeof import('../services/memberSurveys')),
  loadMobileQuarterlySurveyGateStatus: port.surveyGate,
}));
vi.mock('./NativeUnitSettings', () => ({ NativeUnitWorkloadEntry: () => null }));
vi.mock('./LiveAppointmentsFeature', () => ({}));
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
vi.mock('./guideLayers/GuideLayers', () => ({
  NativeFeatureGuide: ({ feature, blocksPractice }: { feature: string; blocksPractice?: () => boolean }) =>
    port.showBallotGuide && feature === 'ballots' ? h('button', { disabled: blocksPractice?.() }, 'Practice in demo') : null,
}));
vi.mock('./StewardDeskSectionsScreen', () => ({}));
vi.mock('./ContextualPulseCard', () => ({}));
vi.mock('./RightsResumeReading', () => ({}));
vi.mock('./TaskDocumentHandoffProvider', () => ({}));
vi.mock('./WorkFilterPresetsCard', () => ({}));
vi.mock('./CaseRowTopicCards', () => ({}));

import { FeatureScreen } from './FeatureScreen';
import { LiveLivedInScreen } from './LiveLivedInScreens';
import { BALLOT_STORAGE_SENTENCE } from '../lib/ballotDisclosure';
import { nativeUiText } from '../lib/nativeUiCopy';

let screen: Rendered | null = null;
const deferred = <T = unknown,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};
const rewards = { summary: { tierName: 'RECORDED REWARDS', totalPoints: 12 }, events: [] };
const event = { id: 'test-event', title: 'Quillmere meeting', startsAt: '2026-12-01T15:00:00Z', eventDate: null, location: 'Hall', eventKind: 'meeting', checkInOffered: false };
const ballot = { id: 'test-ballot', title: 'Quillmere vote', closed: true, closesAt: '2026-11-01T15:00:00Z', receiptCode: null, options: [] };
const cases = [
  { name: 'ballots', node: () => h(FeatureScreen, { featureKey: 'voting' }), read: port.ballots, reply: [ballot], shown: 'Quillmere vote', loading: 'Loading votes', retry: 'Refresh votes' },
  { name: 'events', node: () => h(LiveLivedInScreen, { featureKey: 'events' }), read: port.events, reply: [event], shown: 'Quillmere meeting', loading: 'Loading meetings', retry: 'Try again' },
];

beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks();
  port.showBallotGuide = false;
  port.chapterLabel.mockReset();
  port.ballots.mockReset().mockResolvedValue([ballot]); port.rewards.mockReset().mockResolvedValue(rewards); port.events.mockReset().mockResolvedValue([event]);
  port.removalDetails.mockResolvedValue(new Map());
  port.surveyGate.mockResolvedValue({ status: 'open', gate: null });
  port.context.mockResolvedValue({ available: true });
});
afterEach(async () => { await screen?.unmount(); screen = null; port.app.memberLanguage = 'en'; port.app.sampleHat = null; port.app.regionalFormats = null; port.routerPush.mockReset(); vi.useRealTimers(); setPlatform('ios'); queued.messages = []; });


describe.each([
  ['en', 'point', 'points', 'log', 'logs'],
  ['es', 'punto', 'puntos', 'registro', 'registros'],
])('record counts in %s', (language, point, points, log, logs) => {
  const occurrences = (label: string) => Array.from(screen!.container.querySelectorAll('span'))
    .filter((node) => node.textContent === label).length;

  it.each([1, 2])('names %i logs correctly in the summary and month', async (count) => {
    port.app.memberLanguage = language;
    port.workload.mockResolvedValueOnce({
      stats: {}, logs: Array.from({ length: count }, (_, index) => ({
        id: `log-${index}`, loggedOn: '2026-11-19', priority: 0, pending: 1, todos: 0, referrals: 0, assistanceRequests: 0, note: null,
      })),
    });
    screen = await render(h(LiveLivedInScreen, { featureKey: 'workload' }));
    expect(occurrences(`${count} ${count === 1 ? log : logs}`)).toBe(2);
  });

  // #12829 (ios-steward-469, ios-coordinator-359, ios-vp-356): the daily logs
  // ran straight on from the month totals with no heading, in entry order.
  it('heads the month totals and the daily logs, and runs the days newest first', async () => {
    port.app.memberLanguage = language;
    const entry = (id: string, loggedOn: string) => ({ id, loggedOn, priority: 0, pending: 1, todos: 0, referrals: 0, assistanceRequests: 0, note: id });
    // Read in entry order: an older day logged last comes back first.
    port.workload.mockResolvedValueOnce({ stats: {}, logs: [entry('note-nov-20', '2026-11-20'), entry('note-dec-6', '2026-12-06'), entry('note-nov-22', '2026-11-22')] });
    screen = await render(h(LiveLivedInScreen, { featureKey: 'workload' }));
    const t = nativeUiText(language as 'en' | 'es');
    const all = screen.container.textContent ?? '';
    const monthly = all.indexOf(t('Monthly totals'));
    const daily = all.indexOf(t('Daily logs, newest first'));
    expect(monthly).toBeGreaterThan(-1);
    expect(daily).toBeGreaterThan(monthly);
    const order = ['note-dec-6', 'note-nov-22', 'note-nov-20'].map((note) => all.indexOf(note));
    expect(order[0]).toBeGreaterThan(daily);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});

describe.each<'events' | 'events-desk'>(['events', 'events-desk'])('%s calendar totals', (featureKey) => {
  it.each<['en' | 'es', string, string, string, string, string, string]>([
    ['en', 'Loading meetings', 'Meetings could not be refreshed.', 'Try again', '0 meetings', '1 meeting', 'Dec 1, 2026'],
    ['es', 'Cargando reuniones', 'No se pudieron actualizar las reuniones.', 'Reintentar', '0 reuniones', '1 reunión', '1 dic 2026'],
  ])('counts only a successful read in %s', async (language, loading, failure, retry, zero, one, day) => {
    port.app.memberLanguage = language;
    const initial = deferred();
    const recovery = deferred();
    port.events.mockReturnValueOnce(initial.promise).mockReturnValueOnce(recovery.promise);
    screen = await render(h(LiveLivedInScreen, { featureKey }));
    const text = () => screen!.container.textContent;
    expect(text()).toContain(loading);
    expect(text()).not.toContain(zero);

    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    expect(text()).toContain(failure);
    expect(text()).not.toContain(zero);
    await press(getExposed(screen.container, retry));
    expect(text()).toContain(loading);
    expect(text()).not.toContain(zero);
    await act(async () => recovery.resolve([event]));
    expect(text()).toContain(`${one} · ${day} – ${day}`);
    expect(text()).not.toContain(loading);
    expect(text()).not.toContain(failure);
  });

  // #12797 (android-member-152, ios-steward-345): while the calendar reads, the
  // page draws skeleton event cards under a held count line, and both give
  // way to the list and its count when the read lands.
  it('draws the loading state and holds the count line while the calendar reads', async () => {
    const initial = deferred();
    port.events.mockReturnValueOnce(initial.promise);
    screen = await render(h(LiveLivedInScreen, { featureKey }));
    const find = (id: string) => screen!.container.querySelector(`[data-testid="${id}"]`);
    expect(find('loading-state')?.textContent).toContain('Loading meetings');
    expect(find('events-count-placeholder')).not.toBeNull();
    await act(async () => initial.resolve([event]));
    expect(find('loading-state')).toBeNull();
    expect(find('events-count-placeholder')).toBeNull();
    expect(screen.container.textContent).toContain('1 meeting');
  });

  it.each<['en' | 'es', string, string]>([['en', '0 meetings', 'No meetings'], ['es', '0 reuniones', 'No hay reuniones']])(
    'shows an empty result only after the read succeeds in %s', async (language, total, empty) => {
      port.app.memberLanguage = language;
      port.events.mockResolvedValueOnce([]);
      screen = await render(h(LiveLivedInScreen, { featureKey }));
      expect(screen.container.textContent).toContain(total);
      expect(screen.container.textContent).toContain(empty);
    },
  );
});

const workloadHistory: LivedInWorkload = {
  stats: { enoughData: true, submittersBand: '25-49', period: '2026-Q4' },
  logs: [{
    id: 'workload-1', loggedOn: '2026-11-19', priority: 2, pending: 3, todos: 4,
    referrals: 1, assistanceRequests: 2, unitName: 'Quillmere unit', note: 'Follow up on Friday',
  }],
};

it.each<['en' | 'es', string | undefined, string, string]>([
  ['en', 'Branch', 'History', 'Take this quarter’s survey to help your branch organize with real data. Completing it unlocks these stats and charts.'],
  ['en', undefined, 'History', 'Take this quarter’s survey to help your campaign organize with real data. Completing it unlocks these stats and charts.'],
  ['es', 'Branch', 'Historial', 'Responde la encuesta de este trimestre para ayudar a tu campaña a organizarse con datos reales. Al completarla se abren estas cifras y gráficas.'],
])('keeps personal workload history visible before survey completion in %s (configured term: %s)', async (language, term, history, prompt) => {
  port.app.memberLanguage = language;
  port.chapterLabel.mockImplementation((active) => active ? term : undefined);
  port.surveyGate.mockResolvedValueOnce({
    status: 'locked', gate: { periodKey: '2026-Q4', surveyId: 'quarterly-survey', required: true, completed: false, unlocked: false },
  });
  port.workload.mockResolvedValueOnce(workloadHistory);
  screen = await render(h(LiveLivedInScreen, { featureKey: 'workload' }));
  expect(screen.container.textContent).toContain(history);
  expect(screen.container.textContent).toContain('Follow up on Friday');
  expect(screen.container.textContent).toContain(prompt);
  expect(screen.container.textContent).not.toContain('25-49');
});

it.each([
  ['en', [
    'Log your workload and look back over your history.',
    'History', 'November 2026', '7 pending items and to-dos', 'Nov 19, 2026',
    '25-49 branch submitters · 2026-Q4', 'Priority items: 2', '3 pending · 4 to do · 1 referrals · 2 assistance requests',
  ]],
  ['es', [
    'Registra tu carga de trabajo y revisa tu historial.',
    'Historial', 'noviembre de 2026', 'Pendientes y por hacer en el registro: 7', '19 nov 2026',
    '25-49 personas de la campaña con registros · 2026-Q4', 'Elementos prioritarios: 2',
    'Pendientes: 3 · Por hacer: 4 · Derivaciones: 1 · Solicitudes de ayuda: 2',
  ]],
] satisfies ['en' | 'es', string[]][])('shows the workload history and keeps its records in %s', async (language, labels) => {
  port.app.memberLanguage = language;
  port.chapterLabel.mockImplementation((active) => active ? 'Branch' : undefined);
  port.workload.mockResolvedValueOnce(workloadHistory);
  screen = await render(h(LiveLivedInScreen, { featureKey: 'workload' }));
  if (language === 'es') expect(port.chapterLabel).not.toHaveBeenCalledWith(true);
  for (const label of [...labels, 'Quillmere unit', 'Follow up on Friday']) {
    expect(screen.container.textContent).toContain(label);
  }
});

// #12813: the page opens on the latest log, then
// the folded form, then the history as lists with a line between rows.
it.each<['en' | 'es', string, string, string]>([
  ['en', 'Last logged Nov 19, 2026', '2 priority items · 3 pending · 4 to do', 'History'],
  ['es', 'Último registro: 19 nov 2026', 'Prioritarios: 2 · Pendientes: 3 · Por hacer: 4', 'Historial'],
])('leads with the latest log before the history in %s', async (language, last, figures, history) => {
  port.app.memberLanguage = language;
  port.workload.mockResolvedValueOnce({ ...workloadHistory, logs: [
    { ...workloadHistory.logs[0]!, id: 'older', loggedOn: '2026-11-02', priority: 9 },
    workloadHistory.logs[0]!,
  ] });
  screen = await render(h(LiveLivedInScreen, { featureKey: 'workload' }));
  const all = screen.container.textContent ?? '';
  expect(all).toContain(last);
  expect(all.indexOf(figures)).toBeGreaterThan(all.indexOf(last));
  expect(all.indexOf(history)).toBeGreaterThan(all.indexOf(figures));
});

it('says nothing is logged yet when the history is empty', async () => {
  port.workload.mockResolvedValueOnce({ ...workloadHistory, logs: [] });
  screen = await render(h(LiveLivedInScreen, { featureKey: 'workload' }));
  expect(screen.container.textContent).toContain('Nothing logged yet.');
  expect(screen.container.textContent).not.toContain('Last logged');
});

it('localizes loading and retry, and explains a hidden campaign comparison in Spanish', async () => {
  port.app.memberLanguage = 'es';
  const initial = deferred<LivedInWorkload>();
  port.workload.mockReturnValueOnce(initial.promise);
  port.workload.mockResolvedValueOnce({
    ...workloadHistory, stats: { enoughData: false, minSubmitters: 30 },
    logs: workloadHistory.logs.map((log) => ({ ...log, loggedOn: '' })),
  });
  screen = await render(h(LiveLivedInScreen, { featureKey: 'workload' }));
  expect(screen.container.textContent).toContain('Cargando el historial de carga de trabajo');
  expect(screen.container.textContent).toContain('Obteniendo tu historial más reciente.');
  await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
  expect(screen.container.textContent).toContain('No se pudo actualizar el historial de carga de trabajo.');
  await press(getExposed(screen.container, 'Reintentar'));
  expect(screen.container.textContent).toContain('Comparación con la campaña oculta · se requieren al menos 30 personas');
  expect(screen.container.textContent).toContain('Fecha desconocida');
  expect(screen.container.textContent).toContain('Fecha no disponible');
  expect(screen.container.textContent).not.toContain('2026-Q4');
});

it('lets the worker refresh a comparison read before the survey unlocked', async () => {
  port.chapterLabel.mockImplementation((active) => active ? 'Branch' : undefined);
  port.workload.mockResolvedValueOnce({ ...workloadHistory, stats: { locked: true, enoughData: false } });
  port.workload.mockResolvedValueOnce({ ...workloadHistory, stats: { enoughData: false, minSubmitters: 30 } });
  screen = await render(h(LiveLivedInScreen, { featureKey: 'workload' }));
  expect(screen.container.textContent).toContain('Follow up on Friday');
  expect(screen.container.textContent).not.toContain('minimum');
  await press(getExposed(screen.container, 'Refresh branch comparison'));
  expect(screen.container.textContent).toContain('Branch comparison hidden · minimum 30 submitters');
});

it.each<['en' | 'es', string, string]>([
  ['en', 'Loading votes', 'Checking branch eligibility and your private receipt state.'],
  ['es', 'Cargando votaciones', 'Comprobando si puedes votar en tu campaña y si tienes un comprobante privado.'],
])('uses the right campaign term while votes load in %s and preserves published titles', async (language, loading, eligibility) => {
  port.app.memberLanguage = language;
  const initial = deferred();
  port.ballots.mockReturnValueOnce(initial.promise);
  screen = await render(h(FeatureScreen, { featureKey: 'voting', chapterLabel: 'Branch' }));
  expect(screen.container.textContent).toContain(loading);
  expect(screen.container.textContent).toContain(eligibility);
  expect(screen.container.textContent).not.toContain('Campaign election');

  await act(async () => initial.resolve([{ ...ballot, title: 'Campaign election' }]));
  expect(screen.container.textContent).toContain('Campaign election');
  expect(screen.container.textContent).not.toContain(eligibility);
});

it.each<['en' | 'es', string, string, string, string]>([
  ['en', 'VOTE', 'Open for voting', 'Votes closed', 'Voted'],
  ['es', 'VOTACIÓN', 'Abierta para votar', 'Votación cerrada', 'Ya votaste'],
])('shows open, closed and recorded vote statuses in %s', async (language, kind, open, closed, voted) => {
  port.app.memberLanguage = language;
  port.ballots.mockResolvedValueOnce([
    { ...ballot, id: 'open', closed: false },
    { ...ballot, id: 'closed' },
    { ...ballot, id: 'voted', receiptCode: 'TEST-RECEIPT' },
  ]);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));

  const labels = Array.from(screen.container.querySelectorAll('span'), (node) => node.textContent);
  expect(labels.filter((label) => label === kind)).toHaveLength(3);
  for (const status of [open, closed, voted]) {
    expect(labels.filter((label) => label === status)).toHaveLength(1);
  }
});

// #9446: a closing time is on the reader's own group clock, never the phone's,
// with the ballot's chapter's own time beside it when that clock is another.
it.each<['en' | 'es', string, string]>([
  ['en', 'Oct 31, 2030, 10:00 PM PDT · Nov 1, 2030, 2:00 PM GMT+9', 'Nov 1, 2030, 2:00 PM GMT+9'],
  ['es', '31 oct 2030, 10:00 p. m. PDT · 1 nov 2030, 2:00 p. m. GMT+9', '1 nov 2030, 2:00 p. m. GMT+9'],
])('reads a vote closing time on the reader’s clock and its campaign’s in %s', async (language, both, chapterOnly) => {
  vi.stubEnv('TZ', 'Europe/Berlin');
  port.app.memberLanguage = language;
  const clock = await import('../lib/useSessionViewerTimeZone');
  type Clock = ReturnType<typeof clock.useSessionViewerTimeZone>;
  const zones: Clock['zones'] = { released: true, organization: { timeZone: 'America/Los_Angeles', confirmed: true, canChange: false, confirmedAt: null },
    units: [], chapters: [{ chapterId: 'chapter-tokyo', name: 'Hall', timeZone: 'Asia/Tokyo', ownTimeZone: null, canChange: false }] };
  const read = vi.spyOn(clock, 'useSessionViewerTimeZone').mockReturnValue({ viewerZone: 'America/Los_Angeles', resolvedViewerZone: 'America/Los_Angeles', zones } as Clock);
  try {
    port.ballots.mockResolvedValueOnce([{ ...ballot, chapterId: 'chapter-tokyo', closed: false, closesAt: '2030-11-01T05:00:00Z' }]);
    screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
    const shown = () => screen!.container.textContent?.replace(/[\u00a0\u202f]/gu, ' ') ?? '';
    expect(shown()).toContain(both);
    await screen.unmount();
    read.mockReturnValue({ viewerZone: 'Asia/Tokyo', resolvedViewerZone: 'Asia/Tokyo', zones } as Clock);
    port.ballots.mockResolvedValueOnce([{ ...ballot, chapterId: 'chapter-tokyo', closed: false, closesAt: '2030-11-01T05:00:00Z' }]);
    screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
    expect(shown()).toContain(chapterOnly);
    expect(shown()).not.toContain('PDT');
  } finally { read.mockRestore(); vi.unstubAllEnvs(); }
});

// Tooling ledger 1154: Voting lists open ballots closing soonest first, then
// closed ballots most recent first, not in the order they were seeded.
it('lists votes in date order', async () => {
  port.ballots.mockResolvedValueOnce([
    { ...ballot, id: 'closed-old', title: 'Old closed vote', closesAt: '2026-09-01T15:00:00Z' },
    { ...ballot, id: 'open-late', title: 'Later open vote', closed: false, closesAt: '2030-12-20T15:00:00Z' },
    { ...ballot, id: 'closed-new', title: 'Recent closed vote', closesAt: '2026-11-28T15:00:00Z' },
    { ...ballot, id: 'open-soon', title: 'Sooner open vote', closed: false, closesAt: '2030-12-08T15:00:00Z' },
  ]);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  const text = screen.container.textContent ?? '';
  const order = ['Sooner open vote', 'Later open vote', 'Recent closed vote', 'Old closed vote'].map((title) => text.indexOf(title));
  expect(order.every((at) => at >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
});

// #12829 (ios-steward-456, ios-coordinator-335, ios-advisor-277, ios-vp-346):
// open and closed ballots ran on as one list with no heading between them.
it.each<['en' | 'es', string, string]>([
  ['en', 'Open votes', 'Closed votes'],
  ['es', 'Votaciones abiertas', 'Votaciones cerradas'],
])('heads the open and the closed votes in %s', async (language, openHeading, closedHeading) => {
  port.app.memberLanguage = language;
  port.ballots.mockResolvedValueOnce([
    { ...ballot, id: 'closed-a', title: 'Closed vote A' },
    { ...ballot, id: 'open-a', title: 'Open vote A', closed: false, closesAt: '2030-12-08T15:00:00Z' },
    { ...ballot, id: 'closed-b', title: 'Closed vote B', closesAt: '2026-10-01T15:00:00Z' },
  ]);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  const text = screen.container.textContent ?? '';
  const at = (needle: string) => text.indexOf(needle);
  expect(text.split(openHeading)).toHaveLength(2);
  expect(text.split(closedHeading)).toHaveLength(2);
  expect(at(openHeading)).toBeLessThan(at('Open vote A'));
  expect(at('Open vote A')).toBeLessThan(at(closedHeading));
  expect(at(closedHeading)).toBeLessThan(at('Closed vote A'));
});

it('shows only the closed heading when every vote is closed', async () => {
  port.ballots.mockResolvedValueOnce([{ ...ballot, id: 'closed-only', title: 'Closed only' }]);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  const text = screen.container.textContent ?? '';
  expect(text).toContain('Closed votes');
  expect(text).not.toContain('Open votes');
});

// #10918: TalkBack reads a radio's choice from `checked` and VoiceOver from
// `selected`; the ballot options set only `selected`, so on Android every
// option sounded unchosen. VoiceOver would hear `checked` a second time as the
// radio's value, so each platform gets its own state.
it.each<'ios' | 'android'>(['ios', 'android'])('tells %s which vote option is chosen', async (platform) => {
  setPlatform(platform);
  port.ballots.mockResolvedValueOnce([{ ...ballot, title: 'Meeting times', closed: false, options: [
    { id: 'morning', label: 'Morning hours', labelEs: null },
    { id: 'evening', label: 'Evening hours', labelEs: null },
  ] }]);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  const state = (label: string) => {
    const control = getExposed(screen!.container, label);
    return [control.getAttribute('aria-checked'), control.getAttribute('aria-selected')];
  };
  const chosen = platform === 'android' ? ['true', null] : [null, 'true'];
  const unchosen = platform === 'android' ? ['false', null] : [null, 'false'];
  expect(state('Morning hours')).toEqual(unchosen);
  await press(getExposed(screen.container, 'Morning hours'));
  expect(state('Morning hours')).toEqual(chosen);
  expect(state('Evening hours')).toEqual(unchosen);
});

it('opens the Spanish final-vote confirmation with the selected choice', async () => {
  setPlatform('android');
  port.app.memberLanguage = 'es';
  port.ballots.mockResolvedValueOnce([
    {
      ...ballot, title: 'Meeting times', titleEs: 'Horarios de reunión', closed: false,
      options: [
        { id: 'morning', label: 'Morning hours', labelEs: 'Horario de mañana' },
        { id: 'evening', label: 'Evening hours', labelEs: null },
      ],
    },
  ]);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  expect(screen.container.textContent).not.toContain('Práctica de demostración');
  expect(screen.container.textContent).toContain('Horarios de reunión');
  expect(screen.container.textContent).not.toContain('Meeting times');
  expect(screen.container.textContent).toContain('Tu opción se queda en esta pantalla hasta que emitas tu voto.');
  expect(getExposed(screen.container, 'Opciones de Horarios de reunión').getAttribute('role')).toBe('radiogroup');
  expect(getExposed(screen.container, 'Evening hours').getAttribute('role')).toBe('radio');
  await press(getExposed(screen.container, 'Horario de mañana'));
  await press(getExposed(screen.container, /Cast final vote|Emitir voto definitivo/));

  expect(port.ballotAlert).toHaveBeenCalledExactlyOnceWith(
    '¿Quieres emitir tu voto?',
    'Tu opción es Horario de mañana. No puedes cambiar tu voto después de emitirlo.',
    [{ text: 'Volver', style: 'cancel' }, { text: 'Emitir voto', onPress: port.confirmCast }],
  );
  expect(port.confirmCast).not.toHaveBeenCalled();
  expect(getExposed(screen.container, 'Emitir voto definitivo')).toBeTruthy();
});

it('holds the vote guide restart until the real vote has a receipt', async () => {
  port.showBallotGuide = true;
  const submission = deferred<string>();
  port.submitBallot.mockReturnValueOnce(submission.promise);
  port.ballots.mockResolvedValueOnce([
    { ...ballot, closed: false, options: [{ id: 'morning', label: 'Morning hours' }] },
  ]);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  const practice = () => getExposed(screen!.container, 'Practice in demo');
  expect(practice().hasAttribute('disabled')).toBe(false);
  await press(getExposed(screen.container, 'Morning hours'));
  await press(getExposed(screen.container, 'Cast final vote'));
  const confirm = port.ballotAlert.mock.lastCall?.[2]?.find((button) => button.text === 'Cast vote');
  expect(confirm?.onPress).toBeDefined();
  await act(async () => { confirm?.onPress?.(); });

  expect(port.submitBallot).toHaveBeenCalledOnce();
  expect(practice().hasAttribute('disabled')).toBe(true);
  await act(async () => { submission.resolve('RECORDED-RECEIPT'); });
  expect(screen.container.textContent).toContain('RECORDED-RECEIPT');
  expect(practice().hasAttribute('disabled')).toBe(false);
});

// #15527: a vote whose answer was lost is not called refused. The service test
// (memberCivicWriters.session.test.ts) proves which failure sends each message.
it.each([
  ['a lost connection', 'en', 'The vote could not be confirmed. Refresh to see whether it was counted.', 'The vote could not be confirmed. Refresh to see whether it was counted.'],
  ['a lost connection', 'es', 'The vote could not be confirmed. Refresh to see whether it was counted.', 'No se pudo confirmar el voto. Actualiza para ver si se contó.'],
  ['a refusal', 'en', 'That vote changed, closed, or already has your choice. Refresh and review it again.', 'That vote changed, closed, or already has your choice. Refresh and review it again.'],
  ['a refusal', 'es', 'That vote changed, closed, or already has your choice. Refresh and review it again.', 'Esa votación cambió, se cerró o ya tiene tu elección. Actualízala y revísala de nuevo.'],
  ['a missing receipt', 'es', 'The vote could not be confirmed with a receipt. Refresh before trying again.', 'No se pudo confirmar el voto con un comprobante. Actualiza antes de volver a intentarlo.'],
  ['a changed account', 'es', 'The account changed before this was sent.', 'La cuenta cambió antes de que esto se enviara.'],
])('after %s in %s says so, keeps the chosen option and offers a refresh', async (_failure, language, thrown, shown) => {
  setPlatform('ios');
  port.showBallotGuide = true;
  port.app.memberLanguage = language;
  const open = { ...ballot, closed: false, options: [{ id: 'morning', label: 'Morning hours' }] };
  port.ballots.mockResolvedValueOnce([open]).mockResolvedValueOnce([{ ...open, receiptCode: 'COUNTED-RECEIPT' }]);
  port.submitBallot.mockRejectedValueOnce(new Error(thrown));
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  await press(getExposed(screen.container, 'Morning hours'));
  await press(getExposed(screen.container, /Cast final vote|Emitir voto definitivo/));
  const confirm = port.ballotAlert.mock.lastCall?.[2]?.at(-1);
  await act(async () => { confirm?.onPress?.(); });

  expect(Array.from(screen.container.querySelectorAll('*')).some((node) => node.textContent === shown)).toBe(true);
  expect(getExposed(screen.container, 'Morning hours').getAttribute('aria-selected')).toBe('true');
  await press(getExposed(screen.container, /Refresh votes|Actualizar votaciones/));
  expect(screen.container.textContent).toContain('COUNTED-RECEIPT');
  expect(screen.container.textContent).not.toContain(shown);
});

const DEMO_VOTE_COPY = {
  en: {
    boundary: 'Demo practice: you can choose an answer without casting or saving a vote.',
    action: 'Practice vote', finished: 'Practice complete. No vote was cast or saved.', cast: 'Cast final vote',
  },
  es: {
    boundary: 'Práctica de demostración: puedes elegir una respuesta sin emitir ni guardar un voto.',
    action: 'Practicar el voto', finished: 'Práctica completada. No se emitió ni se guardó ningún voto.', cast: 'Emitir voto definitivo',
  },
};

it.each<['ios' | 'android', 'en' | 'es']>([
  ['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es'],
])('practises on an open demo vote without casting on %s in %s', async (platform, language) => {
  setPlatform(platform);
  port.app.memberLanguage = language;
  port.app.sampleHat = 'member';
  const copy = DEMO_VOTE_COPY[language];
  port.ballots.mockResolvedValueOnce([
    { ...ballot, id: 'demo-open', closed: false, options: [{ id: 'morning', label: '9 AM' }] },
    { ...ballot, id: 'demo-closed', title: 'Archived vote' },
    { ...ballot, id: 'demo-no-choices', title: 'No choices', closed: false, options: [] },
    { ...ballot, id: 'demo-recorded', title: 'Recorded vote', receiptCode: 'PREVIOUS-RECEIPT' },
  ]);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  expect(screen.container.textContent?.split(copy.boundary)).toHaveLength(2);
  expect(screen.container.textContent).not.toContain(copy.cast);
  await press(getExposed(screen.container, '9 AM'));
  await press(getExposed(screen.container, copy.action));
  expect(screen.container.textContent).toContain(copy.finished);
  expect(screen.container.textContent).toContain('PREVIOUS-RECEIPT');
  const optionState = platform === 'android' ? 'aria-checked' : 'aria-selected';
  expect(getExposed(screen.container, '9 AM').getAttribute(optionState)).toBe('false');
  expect(queued.messages).toContain(copy.finished);
  expect(port.confirmCast).not.toHaveBeenCalled();
  expect(port.ballotAlert).not.toHaveBeenCalled();
  expect(port.submitBallot).not.toHaveBeenCalled();
});

// #9504: an election that fills several seats lets each voter choose up to its
// limit; the limit is said before it is reached and the confirmation names them all.
it('lets a voter choose up to the vote limit and confirms every choice', async () => {
  setPlatform('android');
  port.ballots.mockResolvedValueOnce([
    {
      ...ballot, title: 'Trustees', titleEs: null, closed: false, maxSelections: 2,
      options: [
        { id: 'ana', label: 'Ana', labelEs: null },
        { id: 'ben', label: 'Ben', labelEs: null },
        { id: 'cy', label: 'Cy', labelEs: null },
      ],
    },
  ]);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  expect(screen.container.textContent).toContain('Choose up to 2 options.');
  expect(getExposed(screen.container, 'Ana').getAttribute('role')).toBe('checkbox');
  await press(getExposed(screen.container, 'Ana'));
  await press(getExposed(screen.container, 'Cy'));
  expect(screen.container.textContent).toContain('You have chosen 2, the most this vote allows.');
  // #12816 (ios-steward-450): a chosen option shows a check in a box, not a radio dot.
  expect(getExposed(screen.container, 'Ana').textContent).toContain('✓');
  expect(getExposed(screen.container, 'Ben').textContent).not.toContain('✓');
  // A third choice is held back until one is cleared; the line above says why.
  await press(getExposed(screen.container, 'Ben'));
  expect(screen.container.textContent).toContain('You have chosen 2, the most this vote allows.');
  await press(getExposed(screen.container, /Cast final vote/));
  expect(port.ballotAlert).toHaveBeenCalledTimes(1);
  expect(port.ballotAlert.mock.calls[0]?.[1]).toContain('Ana, Cy');
});

it('clears every choice after practising a vote that allows multiple selections', async () => {
  port.app.sampleHat = 'member';
  port.ballots.mockResolvedValueOnce([{ ...ballot, closed: false, maxSelections: 2, options: [
    { id: 'a', label: 'Ana' }, { id: 'b', label: 'Ben' }, { id: 'c', label: 'Cy' },
  ] }]);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  await press(getExposed(screen.container, 'Ana'));
  await press(getExposed(screen.container, 'Ben'));
  await press(getExposed(screen.container, 'Cy'));
  expect(getExposed(screen.container, 'Cy').getAttribute('aria-checked')).toBe('false');
  await press(getExposed(screen.container, 'Practice vote'));
  expect(getExposed(screen.container, 'Ana').getAttribute('aria-checked')).toBe('false');
  expect(getExposed(screen.container, 'Ben').getAttribute('aria-checked')).toBe('false');
  expect(screen.container.textContent).toContain('No vote was cast or saved.');
  expect(port.ballotAlert).not.toHaveBeenCalled();
  expect(port.submitBallot).not.toHaveBeenCalled();
});

it('shows loading, retry and an empty vote list in the saved Spanish', async () => {
  port.app.memberLanguage = 'es';
  let rejectRead!: (error: Error) => void;
  port.ballots.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectRead = reject; }));
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  expect(screen.container.textContent).toContain('Cargando votaciones');
  expect(screen.container.textContent).toContain('Comprobando si puedes votar en tu campaña y si tienes un comprobante privado.');
  await act(async () => { rejectRead(new Error('offline')); });
  expect(screen.container.textContent).toContain('No se pudieron cargar las votaciones. Inténtalo de nuevo.');
  port.ballots.mockResolvedValueOnce([]);
  await press(getExposed(screen.container, 'Actualizar votaciones'));
  expect(screen.container.textContent).toContain('No hay votaciones');
  expect(screen.container.textContent).toContain('Aquí aparecen las votaciones abiertas y las cerradas que se conservan, si puedes consultarlas.');
});

it('shows the secret-ballot disclosure, receipt and read-only state in Spanish', async () => {
  port.app.memberLanguage = 'es';
  port.ballots.mockResolvedValueOnce([
    ballot, { ...ballot, id: 'voted', receiptCode: 'TEST-RECEIPT' },
  ]);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));

  expect(screen.container.textContent).toContain('Voto secreto. Tu opción se guarda sin tu nombre');
  expect(screen.container.textContent).toContain('Comprobante: TEST-RECEIPT');
  expect(screen.container.textContent).toContain('El comprobante muestra que votaste, pero no cómo votaste.');
  // #12847: a closed ballot says "Votación cerrada" once; no extra read-only line.
  expect(screen.container.textContent).toContain('Votación cerrada');
  expect(screen.container.textContent).not.toContain('Esta votación es de solo lectura.');
});

const votingClose = '2025-07-04T02:15:00Z';
const publishedOption = { optionId: 'morning', label: 'Morning hours', labelEs: 'Horario de mañana', votes: 3 };

it.each([
  ['ios', 'en', 'View results for Quillmere vote', 'Morning hours', 'Votes: 3'],
  ['android', 'es', 'Ver resultados de Quillmere vote', 'Horario de mañana', 'Votos: 3'],
] satisfies ['ios' | 'android', 'en' | 'es', string, string, string][])('opens the published tally in Votes on %s in %s', async (platform, language, openLabel, choice, count) => {
  setPlatform(platform);
  port.app.memberLanguage = language;
  port.ballots.mockResolvedValueOnce([ballot, { ...ballot, id: 'open-ballot', title: 'Open Quillmere vote', closed: false }]);
  port.ballotTally.mockResolvedValueOnce({ data: { ballotId: ballot.id, options: [publishedOption] }, error: null });
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));

  expect(port.ballotTally).not.toHaveBeenCalled();
  expect(exposedElements(screen.container).filter((node) => node.getAttribute('aria-label') === openLabel)).toHaveLength(1);
  await press(getExposed(screen.container, openLabel));
  expect(port.ballotTally).toHaveBeenCalledExactlyOnceWith('get_ballot_tally', { p_ballot_id: ballot.id });
  expect(screen.container.textContent).toContain(choice);
  expect(screen.container.textContent).toContain(count);
});

// Record 14904 (as #14400 did for Events and My chapter): open and closed
// ballots each show a page of 10, live and in the demo, so the Voting
// screen's accessibility tree stays small enough for iPhone tools. A paged
// list says how many it holds and how to show the rest.
it.each([
  ['en', null, 'Show earlier closed votes', 'Showing {shown} of 101 closed votes.'],
  ['es', null, 'Mostrar votaciones cerradas anteriores', 'Mostrando {shown} de 101 votaciones cerradas.'],
  ['en', 'member', 'Show earlier closed votes', 'Showing {shown} of 101 closed votes.'],
] satisfies ['en' | 'es', 'member' | null, string, string][])('pages the closed votes ten at a time in %s (demo hat %s)', async (language, hat, more, showing) => {
  port.app.memberLanguage = language;
  port.app.sampleHat = hat;
  port.ballots.mockResolvedValueOnce(Array.from({ length: 101 }, (_, index) => ({
    ...ballot, id: 'history-' + index, title: 'History row ' + (index + 1),
  })));
  try {
    screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
    for (let end = 10; end <= 100; end += 10) {
      expect(screen.container.textContent).toContain('History row ' + end);
      expect(screen.container.textContent).not.toContain('History row ' + (end + 1));
      expect(screen.container.textContent).toContain(showing.replace('{shown}', String(end)));
      await press(getExposed(screen.container, more));
    }
    expect(screen.container.textContent).toContain('History row 101');
    expect(screen.container.textContent).not.toContain(more);
  } finally {
    port.app.sampleHat = null;
  }
});

// #14969: the same button must stay focused until there are no more ballots.
it.each([
  ['en', null, 'closed', 'Show earlier closed votes', 'Showing 20 of 23 closed votes.'],
  ['es', null, 'mixed', 'Mostrar votaciones cerradas anteriores', 'Mostrando 20 de 23 votaciones cerradas.'],
  ['en', 'member', 'mixed', 'Show earlier closed votes', 'Showing 20 of 23 closed votes.'],
  ['es', 'member', 'closed', 'Mostrar votaciones cerradas anteriores', 'Mostrando 20 de 23 votaciones cerradas.'],
  ['en', null, 'open', 'Show more open votes', 'Showing 20 of 23 open votes.'],
] satisfies ['en' | 'es', 'member' | null, 'open' | 'closed' | 'mixed', string, string][])('keeps focus while paging votes in %s (demo hat %s, %s)', async (language, hat, list, more, showing) => {
  port.app.memberLanguage = language;
  port.app.sampleHat = hat;
  const open = { ...ballot, closed: false, closesAt: '2099-07-04T02:15:00Z' };
  const rows = Array.from({ length: 23 }, (_, index) => ({
    ...(list === 'open' ? open : ballot), id: 'row-' + index, title: 'Vote ' + (index + 1),
  }));
  port.ballots.mockResolvedValueOnce(list === 'mixed' ? [open, ...rows] : rows);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  const button = getExposed(screen.container, more);
  button.tabIndex = -1;
  button.focus();
  expect(document.activeElement).toBe(button);

  await press(button);
  expect(screen.container.textContent).toContain(showing);
  expect(button.isConnected, 'Paging replaced the focused control').toBe(true);
  expect(document.activeElement).toBe(getExposed(screen.container, more));

  await press(button);
  expect(screen.container.textContent).not.toContain(more);
});

it('pages open votes before the closed ones, each with its own control', async () => {
  const open = { ...ballot, closed: false, closesAt: '2099-07-04T02:15:00Z', options: [{ id: 'keep', label: 'Keep the schedule' }] };
  const opens = Array.from({ length: 12 }, (_, index) => ({ ...open, id: 'open-' + index, title: 'Open vote ' + String(index + 1).padStart(2, '0'), closesAt: `2099-07-${String(index + 4).padStart(2, '0')}T02:15:00Z` }));
  const archive = Array.from({ length: 12 }, (_, index) => ({ ...ballot, id: 'archive-' + index, title: 'Archived vote ' + String(index + 1).padStart(2, '0') }));
  port.ballots.mockResolvedValueOnce([...archive, ...opens]);

  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  const text = () => screen?.container.textContent ?? '';
  expect(text()).toContain('Open vote 10');
  expect(text()).not.toContain('Open vote 11');
  expect(text()).toContain('Archived vote 10');
  expect(text()).not.toContain('Archived vote 11');
  expect(text()).toContain('Showing 10 of 12 open votes.');
  expect(text()).toContain('Showing 10 of 12 closed votes.');
  // The open list's control sits between the open ballots and the closed heading.
  expect(text().indexOf('Open vote 10')).toBeLessThan(text().indexOf('Show more open votes'));
  expect(text().indexOf('Show more open votes')).toBeLessThan(text().indexOf('Closed votes'));

  await press(getExposed(screen.container, 'Show more open votes'));
  expect(text()).toContain('Open vote 12');
  expect(text()).not.toContain('Show more open votes');
  expect(text()).not.toContain('Archived vote 11');
  expect(text()).not.toContain('Showing 10 of 12 open votes.');
  expect(text()).toContain('Showing 10 of 12 closed votes.');
  await press(getExposed(screen.container, 'Show earlier closed votes'));
  expect(text()).toContain('Archived vote 12');
  expect(text()).not.toContain('Showing');
});

it.each([
  ['en', 'Officer removal details didn’t load. Try again.', 'Refresh votes'],
  ['es', 'No se pudieron cargar los detalles de la destitución. Inténtalo de nuevo.', 'Actualizar votaciones'],
] satisfies ['en' | 'es', string, string][])('keeps votes visible and retries an archive detail failure in %s', async (language, error, retry) => {
  port.app.memberLanguage = language;
  port.app.sampleHat = 'member';
  const details = new Map([[ballot.id, {
    ballotId: ballot.id, targetName: 'Casey Rivera', targetRole: 'officer', reason: 'Recorded reason', outcome: 'retained',
  } satisfies OfficerRemovalDetail]]);
  port.removalDetails.mockRejectedValueOnce(new Error('Detail page unavailable')).mockResolvedValueOnce(details);

  try {
    screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
    expect(screen.container.textContent).toContain('Quillmere vote');
    expect(screen.container.textContent).toContain(error);
    expect(screen.container.textContent).not.toContain('Casey Rivera');

    await press(getExposed(screen.container, retry));
    expect(screen.container.textContent).not.toContain(error);
    expect(screen.container.textContent).toContain('Casey Rivera');
    expect(port.removalDetails).toHaveBeenCalledTimes(2);
  } finally {
    port.app.sampleHat = null;
  }
});

it('keeps unavailable tallies separate from a published count of zero', async () => {
  port.ballotTally
    .mockResolvedValueOnce({ data: null, error: { code: '42501' } })
    .mockResolvedValueOnce({ data: { ballotId: ballot.id, options: null }, error: null })
    .mockResolvedValueOnce({ data: { ballotId: 'different-ballot', options: [publishedOption] }, error: null })
    .mockResolvedValueOnce({ data: { ballotId: ballot.id, options: [{ ...publishedOption, votes: 0 }] }, error: null });
  const mounted = await render(h(FeatureScreen, { featureKey: 'voting' }));
  screen = mounted;
  // After a failure the button reads Try again, and so does its spoken name.
  const showResults = () => getExposed(mounted.container, /^(?:View results|Try again, results) for Quillmere vote$/u);
  await press(showResults());
  expect(screen.container.textContent).toContain('Could not load vote results.');
  await press(showResults());
  expect(screen.container.textContent).toContain('Vote results are unavailable.');
  expect(screen.container.textContent).not.toContain('Votes: 0');
  await press(showResults());
  expect(screen.container.textContent).not.toContain('Morning hours');
  await press(showResults());
  expect(screen.container.textContent).toContain('Votes: 0');
});

// #10918: a failed or unavailable tally was a bare alert that neither screen
// reader spoke, and the retry button was announced as View results. Each
// outcome is now announced once through the shared queue on both platforms
// (its native calls: useAlertAnnouncement.test.tsx), with no live region on
// the line, and a retry that fails the same way is heard again.
it.each([
  ['ios', 'en', 'failed', 'Could not load vote results.', 'Try again, results for Quillmere vote'],
  ['android', 'en', 'failed', 'Could not load vote results.', 'Try again, results for Quillmere vote'],
  ['ios', 'es', 'failed', 'No se pudieron cargar los resultados de la votación.', 'Reintentar, resultados de Quillmere vote'],
  ['android', 'en', 'unavailable', 'Vote results are unavailable.', 'Try again, results for Quillmere vote'],
  ['ios', 'es', 'unavailable', 'Los resultados de la votación no están disponibles.', 'Reintentar, resultados de Quillmere vote'],
] satisfies ['ios' | 'android', 'en' | 'es', 'failed' | 'unavailable', string, string][])('speaks a tally on %s in %s that is %s, again on a repeat, and names the retry by its words', async (platform, language, outcome, spokenFailure, retry) => {
  setPlatform(platform);
  port.app.memberLanguage = language;
  const reply = outcome === 'failed' ? { data: null, error: { code: '42501' } } : { data: { ballotId: ballot.id, options: null }, error: null };
  port.ballotTally.mockResolvedValueOnce(reply).mockResolvedValueOnce(reply);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  await press(getExposed(screen.container, language === 'es' ? 'Ver resultados de Quillmere vote' : 'View results for Quillmere vote'));
  const line = [...screen.container.querySelectorAll('*')].filter((node) => node.textContent === spokenFailure).pop();
  expect(line).toBeTruthy();
  const times = () => queued.messages.filter((message) => message === spokenFailure).length;
  expect(times()).toBe(1);
  expect(liveRegionOf(line) ?? liveRegionOf(line?.parentElement)).toBeUndefined();
  const button = getExposed(screen.container, retry);
  expect(button.textContent).toContain(language === 'es' ? 'Reintentar' : 'Try again');
  expect(exposedElements(screen.container).filter((node) => /^(?:View results|Ver resultados)/u.test(node.getAttribute('aria-label') ?? ''))).toHaveLength(0);
  await press(button);
  expect(times()).toBe(2);
});

it('drops a late tally when the signed-in worker changes', async () => {
  const pending = deferred<{ data: unknown; error: unknown }>();
  port.ballotTally.mockReturnValueOnce(pending.promise);
  const session = port.app.session;
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  await press(getExposed(screen.container, 'View results for Quillmere vote'));

  try {
    port.app.session = { user: { id: 'member-b' } };
    await screen.rerender(h(FeatureScreen, { featureKey: 'voting' }));
    await act(async () => pending.resolve({ data: { ballotId: ballot.id, options: [publishedOption] }, error: null }));
    expect(screen.container.textContent).not.toContain('Morning hours');
    expect(getExposed(screen.container, 'View results for Quillmere vote')).toBeTruthy();
  } finally {
    port.app.session = session;
  }
});

it.each([
  ['ios', 'en', 'Choose one response'],
  ['android', 'es', 'Elige una respuesta'],
] satisfies ['ios' | 'android', 'en' | 'es', string][])('states the single-choice rule before the open vote options on %s in %s', async (platform, language, prompt) => {
  setPlatform(platform);
  port.app.memberLanguage = language;
  port.ballots.mockResolvedValueOnce([
    { ...ballot, id: 'open-ballot', closed: false, options: [{ id: 'morning', label: '9 AM' }, { id: 'afternoon', label: '2 PM' }] },
    { ...ballot, title: 'Previous Quillmere vote' },
  ]);

  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  const groups = screen.container.querySelectorAll('[role="radiogroup"]');
  expect(groups).toHaveLength(1);
  const [group] = groups;
  expect(group?.firstElementChild?.textContent).toBe(prompt);
  expect(group?.querySelectorAll('[role="radio"]')).toHaveLength(2);
  expect(screen.container.textContent?.split(prompt)).toHaveLength(2);
});

it.each([
  ['ios', 'en', 'Closed Jul 3, 2025, 10:15 PM EDT', true, votingClose],
  ['android', 'es', 'Cerró el 3 jul 2025, 10:15 p. m. EDT', true, votingClose],
  ['ios', 'en', 'Closes Jul 3, 2025, 10:15 PM EDT', false, votingClose],
  ['android', 'es', 'Cierra el 3 jul 2025, 10:15 p. m. EDT', false, votingClose],
  ['ios', 'en', 'Closing time unavailable', false, ''],
] satisfies ['ios' | 'android', 'en' | 'es', string, boolean, string][])('shows Votes on %s in %s with “%s”', async (platform, language, label, closed, closesAt) => {
  const previousPlatform = Platform.OS;
  const previousLanguage = port.app.memberLanguage;
  vi.stubEnv('TZ', 'Asia/Tokyo');
  try {
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Asia/Tokyo');
    setPlatform(platform);
    port.app.memberLanguage = language;
    port.ballots.mockResolvedValueOnce([{ ...ballot, closed, closesAt }]);

    screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
    expect(screen.container.textContent).toContain(label);
  } finally {
    vi.unstubAllEnvs();
    port.app.memberLanguage = previousLanguage;
    setPlatform(previousPlatform);
  }
});

it.each<['en' | 'es', string]>([
  ['en', 'Closed'],
  ['es', 'Cerrado'],
])('labels a vote closed ahead of schedule in Votes in %s', async (language, label) => {
  port.app.memberLanguage = language;
  port.ballots.mockResolvedValueOnce([{ ...ballot, closed: true, closesAt: '2099-07-04T02:15:00Z' }]);
  screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
  expect(screen.container.textContent).not.toContain('2099');
  expect([...screen.container.querySelectorAll('span')].map((node) => node.textContent)).toContain(label);
});

it('shows Meetings list loading and empty states in the saved language', async () => {
  port.app.memberLanguage = 'es';
  const late = deferred<typeof event[]>();
  port.events.mockReturnValueOnce(late.promise);
  screen = await render(h(LiveLivedInScreen, { featureKey: 'events' }));
  expect(screen.container.textContent).toContain('Cargando reuniones');
  expect(screen.container.textContent).toContain('Consultando el calendario de la campaña y tu historial de asistencia.');
  await act(async () => late.resolve([]));
  expect(screen.container.textContent).toContain('No hay reuniones');
  expect(screen.container.textContent).toContain('Aquí aparecerán las reuniones publicadas de la campaña.');
});

it.each([true, false])('shows Meetings list sections in Spanish (upcoming: %s)', async (hasUpcoming) => {
  port.app.memberLanguage = 'es';
  vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
  const past = { ...event, id: 'past-event', title: 'Quillmere workshop', startsAt: '2026-11-01T15:00:00Z' };
  port.events.mockResolvedValue(hasUpcoming ? [past, event] : [past]);
  screen = await render(h(LiveLivedInScreen, { featureKey: 'events' }));
  expect(screen.container.textContent).toContain(hasUpcoming ? 'Próximas reuniones · 1' : 'No hay próximas reuniones.');
  expect(screen.container.textContent).toContain('Reuniones pasadas · 1');
  expect(screen.container.textContent).toContain('Quillmere workshop');
  if (hasUpcoming) expect(screen.container.textContent).toContain('Quillmere meeting');
});

describe.each<'ios' | 'android'>(['ios', 'android'])('native feature read deadlines on %s', (os) => {
  for (const test of cases) {
    it(`${test.name}: replaces an unanswered read with a working retry and ignores late data`, async () => {
      setPlatform(os);
      const late = deferred(); test.read.mockReturnValueOnce(late.promise);
      screen = await render(test.node());
      expect(screen.container.textContent).toContain(test.loading);
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
      expect(screen.container.textContent).not.toContain(test.loading);
      getExposed(screen.container, test.retry);
      await act(async () => late.resolve(test.reply));
      expect(screen.container.textContent).not.toContain(test.shown);
      await press(getExposed(screen.container, test.retry));
      expect(screen.container.textContent).toContain(test.shown);
    });
    it(`${test.name}: renders a normal reply`, async () => {
      setPlatform(os); screen = await render(test.node());
      expect(screen.container.textContent).toContain(test.shown);
      expect(screen.container.textContent).not.toContain(test.loading);
    });
  }

  it('Meetings bounds the source-context read as part of the same load', async () => {
    setPlatform(os); port.context.mockReturnValueOnce(new Promise(() => {}));
    screen = await render(h(LiveLivedInScreen, { featureKey: 'events', sourceID: 'test-event' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    getExposed(screen.container, 'Try again');
    expect(screen.container.textContent).not.toContain('Loading meetings');
    await press(getExposed(screen.container, 'Try again'));
    expect(screen.container.textContent).toContain('Quillmere meeting');
  });
});

// #14158 (A5): before a secret ballot, under the page's secrecy
// explanation, a US member can open what the rights guide says about
// retaliation, as the Collective actions list offers it before Join.
describe.each<'ios' | 'android'>(['ios', 'android'])('Votes retaliation guide on %s', (platform) => {
  const openBallot = { ...ballot, id: 'open-guide', title: 'Open guide vote', closed: false, closesAt: '2099-07-04T02:15:00Z', options: [{ id: 'keep', label: 'Keep the schedule' }] };
  const label = { en: 'Read what the rights guide says about retaliation', es: 'Lee lo que dice la guía de derechos sobre las represalias' };
  const note = { en: 'The rights guide is general information, not legal advice.', es: 'La guía de derechos es información general, no asesoría legal.' };

  it.each<'en' | 'es'>(['en', 'es'])('sits under the secrecy explanation and opens the guide (%s)', async (language) => {
    setPlatform(platform);
    port.app.memberLanguage = language;
    port.app.regionalFormats = { country: 'US' };
    port.ballots.mockResolvedValueOnce([openBallot, ballot]);
    screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
    const text = screen.container.textContent ?? '';
    const secrecy = text.indexOf(nativeUiText(language)(BALLOT_STORAGE_SENTENCE));
    expect(secrecy).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(note[language])).toBeGreaterThan(secrecy);
    expect(text.indexOf(label[language])).toBeGreaterThan(text.indexOf(note[language]));
    expect(text.indexOf(openBallot.title)).toBeGreaterThan(text.indexOf(label[language]));
    expect(port.routerPush).not.toHaveBeenCalled();
    await press(getExposed(screen.container, label[language]));
    await vi.waitFor(() => expect(port.routerPush).toHaveBeenCalledExactlyOnceWith('/feature/rights?source=rights%3Aretaliation'));
  });

  it('also shows under the demo practice line', async () => {
    setPlatform(platform);
    port.app.sampleHat = 'member';
    port.app.regionalFormats = { country: 'US' };
    port.ballots.mockResolvedValueOnce([openBallot]);
    screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
    const text = screen.container.textContent ?? '';
    expect(text.indexOf(note.en)).toBeGreaterThan(text.indexOf('Demo practice'));
    expect(getExposed(screen.container, label.en)).toBeTruthy();
  });

  it.each([
    ['only voted and closed votes', 'US', [{ ...openBallot, receiptCode: 'SG-ABCD-EFGH' }, ballot]],
    ['no rights guide in the country', 'CA', [openBallot]],
    ['no country', null, [openBallot]],
  ] satisfies [string, string | null, unknown[]][])('hides both lines with %s', async (_case, country, ballots) => {
    setPlatform(platform);
    port.app.regionalFormats = country ? { country } : null;
    port.ballots.mockResolvedValueOnce(ballots);
    screen = await render(h(FeatureScreen, { featureKey: 'voting' }));
    expect(screen.container.textContent).toContain(openBallot.title);
    expect(screen.container.textContent).not.toMatch(/not legal advice|retaliation/);
  });
});

const CLOCK_PLATFORMS: ('ios' | 'android')[] = ['ios', 'android'];
const CLOCK_LANGUAGES: ('en' | 'es')[] = ['en', 'es'];
for (const os of CLOCK_PLATFORMS) for (const language of CLOCK_LANGUAGES) {
}

it.each([
  ['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es'],
] satisfies ['ios' | 'android', 'en' | 'es'][])('dates meetings by the worker clock across midnight (%s, %s)', async (os, language) => {
  setPlatform(os);
  port.app.memberLanguage = language;
  const clock = await import('../lib/useSessionViewerTimeZone');
  const read = vi.spyOn(clock, 'useSessionViewerTimeZone').mockReturnValue({
    clockReading: false, viewerZone: 'Asia/Tokyo', resolvedViewerZone: 'Asia/Tokyo',
    zones: { released: true, organization: { timeZone: 'Europe/Berlin', confirmed: true, canChange: false, confirmedAt: null },
      units: [], chapters: [{ chapterId: 'chapter-a', name: 'Hall', timeZone: 'America/Los_Angeles', ownTimeZone: null, canChange: false }] },
  });
  try {
    vi.setSystemTime(new Date('2026-08-31T15:15:00Z'));
    port.events.mockResolvedValueOnce([{ ...event, startsAt: '2026-08-31T15:00:00Z', chapterID: 'chapter-a' }]);
    screen = await render(h(LiveLivedInScreen, { featureKey: 'events' }));
    const text = screen.container.textContent ?? '';
    expect(text).toMatch(language === 'en' ? /Sep 1.*12:00.*GMT\+9/ : /1 (?:de )?sept?.*12:00.*GMT\+9/);
    expect(text).toMatch(/8:00.*PDT/);
  } finally { read.mockRestore(); }
});

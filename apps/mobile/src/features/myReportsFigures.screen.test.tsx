// @vitest-environment jsdom
import { act, createElement as h, type PropsWithChildren } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { stubPlainRequire } from '../testing/plainRequire';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

// Record #13856, lines 1, 3 and 4: the website's other My reports cards on
// the phone, their saved layout (Customize and Build a chart), and turnout
// and the union's figures, in English and Spanish.
const load = vi.hoisted(() => ({
  report: vi.fn(), rewards: vi.fn(), workload: vi.fn(), rpc: vi.fn(),
  language: 'en' as NativeLanguage, organizationID: 'org-a', chapterID: 'chapter-a', roles: [] as string[], zone: 'America/New_York',
  createFile: vi.fn(),
  available: vi.fn(), share: vi.fn(), write: vi.fn(), cleanup: vi.fn(),
  inputs: vi.fn(), layoutRead: vi.fn(), save: vi.fn(),
}));
// The Customize sheet draws its rows while open, as the shared sheet does.
vi.mock('../components/BottomSheet', () => ({ BottomSheet: ({ open, children }: PropsWithChildren<{ open: boolean }>) => (open ? children : null) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) }));
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: () => {} }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: load.zone }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  session: { user: { id: 'person-a' }, access_token: 'fixture' }, organizationID: load.organizationID,
  chapterMemberships: [{ selected: true, organizationID: load.organizationID, chapterID: load.chapterID }],
  sessionRestricted: false, captureAuthenticatedSessionGuard: () => () => true,
  authorizedRoles: load.roles, chapterRoles: load.roles, organizationRoles: [],
  dashboard: { member: { id: 'person-a', chapterID: 'chapter-a' } },
  sampleHat: null, liveSampleBackend: false, memberLanguage: load.language,
}) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('./TaskDocumentHandoffProvider', () => ({ useTaskDocumentHandoff: () => ({ active: false, pending: null }) }));
vi.mock('./WorkFilterPresetsCard', async () => ({ WorkFilterButton: (await import('../testing/uiStandIn')).Button, WorkFilterPresetsCard: () => null }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null, NativeCoachMark: () => null, NativeOrgStartGuide: () => null }));
vi.mock('./RightsResumeReading', () => ({ ContinueReadingCard: () => null, RightsReadingSections: () => null, rightsBookmarks: {}, useRightsBookmark: () => null, useRightsReadingScope: () => null }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../components/AskCompassButton', () => ({ AskCompassButton: () => null }));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: () => null }));
vi.mock('../components/QuarterlySurveyGate', () => ({ QuarterlySurveyGate: ({ children }: PropsWithChildren) => children }));
vi.mock('./ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => null }));
vi.mock('./learning/LearningContentManager', () => ({ LearningContentManager: () => null }));
vi.mock('./learning/LearningLibrarySection', () => ({ LearningLibrarySection: () => null }));
vi.mock('./CaseRowTopicCards', () => ({ ChapterCaseRowTopicCard: () => null }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => ({ context: async () => ({ available: true }) }) }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), select: vi.fn() } }));
vi.mock('../services/supabase', () => ({
  loadMobileMemberReportCard: load.report, getSupabaseClient: () => ({ rpc: load.rpc }),
  captureSessionWriter: () => stubSessionWriter(() => ({ rpc: load.rpc }), 'person-a'),
}));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(), isCalendarExportAvailable: () => false }));
vi.mock('../services/livedIn', () => ({ loadMobileTasksHistory: vi.fn(), loadMobileContributions: async () => ({ currentRung: null, totalVerified: 0, recentVerified: 0, rules: [], events: [] }), loadMobileWorkloadHistory: load.workload }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: load.available, shareAsync: load.share }));
// Lines 1, 3 and 4 have their own reads; until a test gives figures, they stay
// loading, so the export holds the phone's own cards only.
vi.mock('../services/myReports', () => ({ loadMyReportsInputs: load.inputs, loadReportLayout: load.layoutRead, saveReportLayout: load.save }));
vi.mock('../services/attachments', () => ({
  createOpaqueAttachmentCacheFile: load.createFile,
  cleanupLocalURI: load.cleanup,
}));

import { LiveLivedInScreen } from './LiveLivedInScreens';

afterAll(stubPlainRequire({ '../lib/config': { mobileConfig: { supabaseUrl: '' } } }));

let screen: Rendered | null = null;
beforeEach(() => {
  load.language = 'en'; load.organizationID = 'org-a'; load.chapterID = 'chapter-a'; load.roles = []; load.zone = 'America/New_York';
  load.inputs.mockReset().mockReturnValue(new Promise(() => {}));
  load.layoutRead.mockReset().mockResolvedValue(null);
  load.save.mockReset().mockResolvedValue(undefined);
  load.createFile.mockReset().mockResolvedValue({ uri: 'file://cache/attachments/opaque.csv', write: load.write });
  load.available.mockReset().mockResolvedValue(true);
  load.share.mockReset().mockResolvedValue(undefined);
  load.write.mockReset();
  load.cleanup.mockReset().mockResolvedValue(undefined);
  load.report.mockReset().mockResolvedValue({ overall: 83, participation: 90, profileReadiness: 100, followThrough: 60 });
  // 06:30 UTC on Nov 19 is Nov 19 in New York and still Nov 18 in Los Angeles.
  load.rewards.mockReset().mockResolvedValue({ summary: { totalPoints: 1250 }, events: [{ occurredAt: '2026-11-02T15:00:00Z' }, { occurredAt: '2026-11-19T06:30:00Z' }] });
  load.workload.mockReset().mockResolvedValue({ logs: [{ pending: 1, todos: 2, loggedOn: '2026-11-20' }] });
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

const figures = () => ({
  rewards: { totalPoints: 1250, tierNumber: 2, pointsToGo: 250, nextTierName: 'Organizer', weekStreak: 3, actionsYtd: 12 },
  tiers: [{ tier: 2, name: 'Backer', minPoints: 1000 }, { tier: 3, name: 'Organizer', minPoints: 1500 }],
  weekActions: [{ actionKind: 'vote', occurredAt: '2026-11-17T15:00:00Z' }],
  votes: [{ kind: 'ballot', title: 'Contract vote', cast: true, closed: false, quorum: { totalVotes: 30, quorumTarget: 40 } }],
  cases: [{ status: 'active', caseType: 'Discipline' }],
  lessons: [],
  workload: [{ createdAt: '2026-11-20T15:00:00Z', total: 7 }],
  union: { state: 'locked' },
});
const text = () => screen?.container.textContent ?? '';
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
async function openReports() {
  load.inputs.mockReset().mockResolvedValue(figures());
  screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
  await settle();
}

const platforms: Array<'ios' | 'android'> = ['ios', 'android'];
const languages: NativeLanguage[] = ['en', 'es'];
async function exportRows() {
  await press(getExposed(screen!.container, load.language === 'es' ? 'Exportar informes' : 'Export reports'));
  return String(load.write.mock.lastCall?.[0]).split('\r\n');
}

describe.each(platforms)('participation report on %s', (platform) => {
  it.each(languages)('shows and exports the same two counts in %s, including zero days', async (language) => {
    setPlatform(platform);
    load.language = language;
    load.report.mockResolvedValue({
      overall: 60, participation: 60, profileReadiness: 100, followThrough: 20,
      signals: [
        { label: 'Days since last activity', value: 0 },
        { label: 'Other server label', value: 99 },
        { label: 'Protected activities (180 days)', value: 1234 },
      ],
    });
    await openReports();
    expect(text()).toContain('60/100');
    const activities = language === 'es' ? 'Actividades protegidas (180 días)' : 'Protected activities (180 days)';
    const recency = language === 'es' ? 'Días desde tu última participación registrada' : 'Days since your last recorded participation';
    expect(text()).toContain(`${activities}: 1,234`);
    expect(text()).toContain(`${recency}: 0`);
    expect(text()).not.toContain('Other server label');
    if (language === 'es') expect(text()).not.toMatch(/Protected activities|Days since/);
    const rows = await exportRows();
    expect(rows[0]).toBe(language === 'es' ? 'clave,título,período,valor,detalle' : 'key,title,period,value,detail');
    expect(rows.slice(5, 7)).toEqual([
      `report-card.protectedActivities,${activities},,"1,234",`,
      `report-card.daysSinceLastActivity,${recency},,0,`,
    ]);
    expect(rows[7]).toMatch(/^participation,/);
    expect(rows.join('\n')).not.toContain('Other server label');
    expect(load.report).toHaveBeenCalledTimes(1);
  });

  it('omits an absent count without losing the other one', async () => {
    setPlatform(platform);
    load.report.mockResolvedValue({ overall: 60, participation: 60, signals: [
      { label: 'Protected activities (180 days)' }, { label: 'Days since last activity', value: 4 },
    ] });
    await openReports();
    expect(text()).not.toContain('Protected activities');
    expect(text()).toContain('Days since your last recorded participation: 4');
    const rows = await exportRows();
    expect(rows.join('\n')).not.toContain('Protected activities');
    expect(rows[3]).toBe('report-card.daysSinceLastActivity,Days since your last recorded participation,,4,');
  });

  it('offers no export during loading and retires the counts if the campaign changes before sharing', async () => {
    setPlatform(platform);
    let resolveReport!: (report: unknown) => void;
    load.report.mockReturnValueOnce(new Promise((resolve) => { resolveReport = resolve; }));
    await openReports();
    expect(() => getExposed(screen!.container, 'Export reports')).toThrow();
    await act(async () => { resolveReport({
      overall: 60, participation: 60, signals: [{ label: 'Protected activities (180 days)', value: 6 }],
    }); });
    expect(text()).toContain('Protected activities (180 days): 6');
    expect(text()).not.toContain('Days since');
    let finishCreate!: () => void;
    load.createFile.mockReturnValueOnce(new Promise((resolve) => {
      finishCreate = () => resolve({ uri: 'file://cache/attachments/opaque.csv', write: load.write });
    }));
    await press(getExposed(screen!.container, 'Export reports'));
    expect(load.createFile).toHaveBeenCalledTimes(1);
    load.chapterID = 'chapter-b';
    await screen!.rerender(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    await act(async () => { finishCreate(); });
    expect(load.write).not.toHaveBeenCalled();
    expect(load.share).not.toHaveBeenCalled();
    expect(load.cleanup).toHaveBeenCalledWith('file://cache/attachments/opaque.csv');
  });

  it.each(languages)('distinguishes failure from an empty retry in %s', async (language) => {
    setPlatform(platform);
    load.language = language;
    const failure = language === 'es' ? 'No se pudo actualizar el reporte de participación' : 'Participation report card could not be refreshed';
    const empty = language === 'es' ? 'Tu reporte se está preparando' : 'Your report card is warming up';
    const retry = language === 'es' ? 'Intentar de nuevo' : 'Try again';
    load.report.mockRejectedValueOnce(new Error('read failed')).mockResolvedValueOnce({ overall: null, signals: [] });
    await openReports();
    expect(text()).toContain(failure);
    expect(text()).not.toContain(empty);
    const failedRows = await exportRows();
    expect(load.report).toHaveBeenCalledTimes(1);
    expect(failedRows[1]).toContain(failure);
    expect(failedRows[2]).toMatch(/^participation,/);
    await press(getExposed(screen!.container, retry));
    await settle();
    expect(load.report).toHaveBeenCalledTimes(2);
    expect(text()).toContain(empty);
    expect(text()).not.toContain(failure);
    expect(text()).not.toMatch(/Protected activities|Actividades protegidas|Days since|Días desde/);
    const emptyRows = await exportRows();
    expect(emptyRows[1]).toContain(empty);
    expect(emptyRows[2]).toMatch(/^participation,/);
    expect(load.report).toHaveBeenCalledTimes(2);
  });
});

describe('the website cards on the phone', () => {
  it('draws the six missing cards, vote turnout and the union panels in English', async () => {
    await openReports();
    for (const words of ['WEEKLY GOAL', '1/5', 'VOTES RECORD', '1 of 1', 'ACTIONS COMPLETED',
      'MY ISSUES', '1 open', 'VOTE TURNOUT', 'Contract vote · 30 of 40 votes needed for quorum', 'WINS AND ACTIONS BY MONTH',
      "Answer this quarter's worker survey to see your union's figures."]) expect(text()).toContain(words);
    expect(getExposed(screen!.container, 'Contract vote · 30 of 40 votes needed for quorum: 75%')).toBeTruthy();
  });

  it('draws them in Spanish', async () => {
    load.language = 'es';
    await openReports();
    for (const words of ['META SEMANAL', 'HISTORIAL DE VOTO', 'MIS ASUNTOS', '1 abierto', 'PARTICIPACIÓN EN VOTACIONES', 'Personalizar']) expect(text()).toContain(words);
  });

  it('follows the saved layout: its order, and no hidden card on screen or in the export', async () => {
    load.layoutRead.mockResolvedValue({ order: ['cases', 'weekly'], hidden: ['streak', 'union-monthly'], custom: [{ id: 'c-1', metric: 'actions', kind: 'stat', range: 'ytd' }] });
    await openReports();
    expect(text().indexOf('MY ISSUES')).toBeLessThan(text().indexOf('WEEKLY GOAL'));
    expect(text()).toContain('7 days · custom');
    await press(getExposed(screen!.container, 'Export reports'));
    const csv = String(load.write.mock.calls[0]?.[0]);
    expect(csv).not.toContain('union-monthly,');
    expect(csv).toContain('c-1,Actions completed,7 days · custom,1,Custom chart for My reports. It does not appear in Pulse.');
    expect(csv.indexOf('\r\nissues,')).toBeLessThan(csv.indexOf('\r\nweekly,'));
  });
});

describe('Customize and Build a chart', () => {
  it('hides, moves, builds and deletes a chart, saving each layout the website keeps', async () => {
    await openReports();
    await press(getExposed(screen!.container, 'Customize'));
    await press(getExposed(screen!.container, 'Show Weekly goal'));
    expect(load.save).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ hidden: ['weekly'] }));
    expect(text()).not.toContain('WEEKLY GOAL');
    await press(getExposed(screen!.container, 'Move My issues up'));
    const moved = load.save.mock.lastCall?.[1] as { order: string[] };
    expect(moved.order.indexOf('cases')).toBeLessThan(moved.order.indexOf('actions'));
    await press(getExposed(screen!.container, 'Actions'));
    await press(getExposed(screen!.container, 'Big number'));
    await press(getExposed(screen!.container, 'Add chart'));
    const built = load.save.mock.lastCall?.[1] as { custom: { id: string; metric: string; kind: string; range: string }[] };
    expect(built.custom).toEqual([expect.objectContaining({ metric: 'actions', kind: 'stat', range: 'recent' })]);
    expect(built.custom[0]?.id).toMatch(/^c-[a-z0-9-]{1,70}$/);
    expect(text()).toContain('7 days · custom');
    await press(getExposed(screen!.container, 'Delete Actions completed permanently'));
    expect(load.save.mock.lastCall?.[1]).toMatchObject({ custom: [] });
    expect(text()).not.toContain('7 days · custom');
  });

  it('holds every change until the figures are read, saying why (ledger 1702)', async () => {
    screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    await settle();
    await press(getExposed(screen!.container, 'Customize'));
    const move = getExposed(screen!.container, 'Move Participation down');
    expect([move.getAttribute('aria-disabled'), move.getAttribute('aria-description')]).toEqual(['true', 'Your figures are still loading.']);
    await press(move);
    expect(getExposed(screen!.container, 'Show Participation, Your figures are still loading.')).toBeTruthy();
    expect(load.save).not.toHaveBeenCalled();
  });

  it('says when a layout could not be saved, and keeps the change on screen', async () => {
    load.save.mockRejectedValue(new Error('offline'));
    await openReports();
    await press(getExposed(screen!.container, 'Customize'));
    await press(getExposed(screen!.container, 'Show My issues'));
    await settle();
    expect(text()).toContain('We couldn’t confirm that your report layout was saved.');
    expect(text()).not.toContain('MY CASES');
  });

  it('refuses changes, saying why, when the saved layout could not be read', async () => {
    load.layoutRead.mockRejectedValue(new Error('mfa required'));
    await openReports();
    await press(getExposed(screen!.container, 'Customize'));
    expect(text()).toContain('Your saved layout could not be read, so changes cannot be saved now.');
    await press(getExposed(screen!.container, 'Add chart'));
    // Ledger 1709: the held switch is announced with its state and the reason.
    const held = getExposed(screen!.container, 'Show Weekly goal, Your saved layout could not be read, so changes cannot be saved now. Open My reports again to try.');
    expect([held.getAttribute('role'), held.getAttribute('aria-disabled'), held.getAttribute('aria-checked')]).toEqual(['switch', 'true', 'true']);
    await press(held);
    expect(load.save).not.toHaveBeenCalled();
    expect(text()).toContain('WEEKLY GOAL');
  });
});

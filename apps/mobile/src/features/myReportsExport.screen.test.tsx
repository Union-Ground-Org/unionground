// @vitest-environment jsdom
import { act, createElement as h, type PropsWithChildren } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { stubPlainRequire } from '../testing/plainRequire';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

// Record #13856 line 2: My reports exports exactly what its cards show, in
// the app's language, with days read in the reader's group time zone, and
// shares nothing once the person, organization or role changed.
const load = vi.hoisted(() => ({
  report: vi.fn(), rewards: vi.fn(), workload: vi.fn(), rpc: vi.fn(),
  language: 'en' as NativeLanguage, organizationID: 'org-a', chapterID: 'chapter-a', roles: [] as string[], zone: 'America/New_York',
  createFile: vi.fn(),
  available: vi.fn(), share: vi.fn(), write: vi.fn(), cleanup: vi.fn(),
  inputs: vi.fn(), layoutRead: vi.fn(), save: vi.fn(),
}));
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) }));
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: () => {} }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: load.zone }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', session: { user: { id: 'person-a' }, access_token: 'fixture' }, organizationID: load.organizationID,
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
// The report-card helper reaches root web modules installed only at the
// repository root; the fixture supplies its normalized scores.
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: (report: unknown) => report }));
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
  load.report.mockReset().mockResolvedValue({ state: 'ready', overall: 83, components: [{ id: 'participation', score: 89 }, { id: 'profileReadiness', score: null }] });
  // 06:30 UTC on Nov 19 is Nov 19 in New York and still Nov 18 in Los Angeles.
  load.rewards.mockReset().mockResolvedValue({ summary: { totalPoints: 1250 }, events: [{ occurredAt: '2026-11-02T15:00:00Z' }, { occurredAt: '2026-11-19T06:30:00Z' }] });
  load.workload.mockReset().mockResolvedValue({ logs: [{ pending: 1, todos: 2, loggedOn: '2026-11-20' }] });
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

function exportedCsv(): string {
  expect(load.write).toHaveBeenCalledTimes(1);
  return String(load.write.mock.calls[0]?.[0]);
}

const contact = { id: 'a'.repeat(64), occurredAt: '2026-11-19T06:30:00Z', eventType: 'authorized_contact', participation: true, followThrough: true };
const page = { locked: false, readAt: '2026-11-20T19:00:00Z', participationCount: 28, followThroughCount: 1,
  events: [contact], nextCursor: { id: contact.id, occurredAt: contact.occurredAt } };

describe('the personal report card', () => {
  it('translates the signals and the sharing limits, and clears a page when the survey locks', async () => {
    load.language = 'es';
    load.report.mockResolvedValue({ state: 'ready', overall: 43, components: [{ id: 'participation', score: 10 }],
      signals: [{ label: 'Protected activities (180 days)', value: 28 }, { label: 'Days since last activity', value: 2 }] });
    load.rpc.mockReset().mockResolvedValueOnce({ data: page }).mockResolvedValueOnce({ data: { locked: true, events: [], nextCursor: null } });
    screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    expect(screen.container.textContent).toContain('Actividades protegidas (180 días): 28');
    expect(screen.container.textContent).toContain('Días desde tu última participación registrada: 2');
    expect(screen.container.textContent).toContain('Próximo paso:');
    await press(getExposed(screen.container, '¿Cómo se calcula?'));
    expect(screen.container.textContent).toMatch(/25 trabajadores activos o menos/);
    expect(screen.container.textContent).toContain('Contacto de miembro del comité sobre ti');
    await press(getExposed(screen.container, 'Cargar actividades anteriores'));
    expect(screen.container.textContent).toContain('Responde la encuesta');
    expect(screen.container.textContent).not.toContain('Contacto de miembro del comité sobre ti');
  });

  it('drops rows on access refusal, retries from the start and closes on a role change', async () => {
    load.rpc.mockReset().mockResolvedValueOnce({ data: page }).mockResolvedValueOnce({ error: { code: '42501' } }).mockResolvedValueOnce({ data: page });
    screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    await press(getExposed(screen.container, 'How is this counted?'));
    await press(getExposed(screen.container, 'Load older meetings'));
    expect(screen.container.textContent).not.toContain('Committee member contact about you');
    await press(getExposed(screen.container, 'Try again'));
    expect(load.rpc.mock.calls[2]?.[1]).toMatchObject({ p_before_id: null, p_before_at: null });
    expect(screen.container.textContent).toContain('Committee member contact about you');
    load.roles = ['steward'];
    await screen.rerender(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    expect(screen.container.textContent).not.toContain('Committee member contact about you');
  });

  it('loads only on demand, pages private meetings in the group zone and keeps them out of the export', async () => {
    load.zone = 'America/Los_Angeles';
    load.rpc.mockReset().mockResolvedValueOnce({ data: page }).mockResolvedValueOnce({ data: {
      ...page, nextCursor: null, events: [{ ...contact, id: 'b'.repeat(64), eventType: 'poll_vote', followThrough: false, choice: 'private choice' }],
    } });
    screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    expect(load.rpc).not.toHaveBeenCalled();
    await press(getExposed(screen.container, 'How is this counted?'));
    expect(load.rpc).toHaveBeenCalledWith('get_my_analytics_counted_events', {
      p_expected_organization_id: 'org-a', p_page_size: 25, p_before_at: null, p_before_id: null,
    });
    expect(screen.container.textContent).toContain('Next step:');
    expect(screen.container.textContent).toContain('28 participation events');
    expect(screen.container.textContent).toContain('Committee member contact about you');
    expect(screen.container.textContent).toContain('Nov 18, 2026,');
    await press(getExposed(screen.container, 'Load older meetings'));
    expect(load.rpc.mock.calls[1]?.[1]).toMatchObject({ p_before_id: contact.id, p_before_at: contact.occurredAt });
    expect(screen.container.textContent).toContain('Participation only');
    expect(screen.container.textContent).not.toContain('private choice');
    await press(getExposed(screen.container, 'Export reports'));
    expect(exportedCsv()).not.toMatch(/Committee contact|private choice|28 participation events/);
  });
});

describe('exporting My reports', () => {
  it('exports exactly the English cards shown, with days on the group\'s calendar', async () => {
    load.zone = 'America/Los_Angeles';
    screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    const text = screen.container.textContent ?? '';
    expect(text).toContain('Nov 20, 2026 – Nov 20, 2026');
    await press(getExposed(screen.container, 'Export reports'));
    expect(exportedCsv().split('\r\n')).toEqual([
      'key,title,period,value,detail',
      'report-card,REPORT CARD,,83/100,Participation report card · Your own activity only. Issue volume never lowers this score.',
      'report-card.participation,Participation,,89,',
      'report-card.profileReadiness,Profile readiness,,—,',
      'participation,CONTRIBUTIONS,,0 verified contributions,0 in 90 days · Yours · all retained history · Voluntary work another person verified. Never a score or a rank.',
      'workload,WORKLOAD,"Nov 20, 2026 – Nov 20, 2026",3 pending items and to-dos,1 log · Yours · all retained history',
    ]);
    // Every exported figure is on the screen.
    for (const figure of ['83/100', '3 pending items and to-dos', 'Nov 20, 2026 – Nov 20, 2026']) expect(text).toContain(figure);
    expect(load.share).toHaveBeenCalledWith('file://cache/attachments/opaque.csv', expect.objectContaining({ mimeType: 'text/csv', dialogTitle: 'Share your reports' }));
    expect(load.cleanup).toHaveBeenCalledWith('file://cache/attachments/opaque.csv');
  });

  it('exports the Spanish screen in Spanish, with the website\'s Spanish header', async () => {
    load.language = 'es';
    screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    expect(screen.container.textContent).toContain('20 nov');
    await press(getExposed(screen.container, 'Exportar informes'));
    const lines = exportedCsv().split('\r\n');
    expect(lines[0]).toBe('clave,título,período,valor,detalle');
    expect(lines[1]).toContain('Reporte de participación');
    expect(load.share).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ dialogTitle: 'Compartir tus informes' }));
  });

  it('exports an unavailable report card as unavailable', async () => {
    load.report.mockReset().mockRejectedValue(new Error('read refused'));
    screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    expect(screen.container.textContent).toContain('Participation report card could not be refreshed');
    await press(getExposed(screen.container, 'Export reports'));
    const lines = exportedCsv().split('\r\n');
    expect(lines[1]).toBe('report-card,REPORT CARD,,Unavailable,Participation report card could not be refreshed · Your own activity only. Issue volume never lowers this score.');
    expect(lines.some((line) => line.startsWith('report-card.'))).toBe(false);
  });

  it('says there is nothing to export yet when no card holds a figure', async () => {
    load.report.mockReset().mockResolvedValue({ state: 'empty', overall: null, components: [] });
    load.rewards.mockReset().mockResolvedValue({ summary: { totalPoints: 0 }, events: [] });
    load.workload.mockReset().mockResolvedValue({ logs: [] });
    screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    expect(screen.container.textContent).toContain('There are no reports to export yet.');
    expect(() => getExposed(screen!.container, 'Export reports')).toThrow();
  });

  it('shares nothing after the organization changed', async () => {
    screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    load.organizationID = 'org-b';
    await screen.rerender(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    await press(getExposed(screen.container, 'Export reports'));
    expect(load.share).not.toHaveBeenCalled();
    expect(screen.container.textContent).toContain('Your account, organization or role changed, so nothing was shared.');
  });

  it('names a phone that cannot share and a share that failed, and is quiet when the sheet is closed', async () => {
    load.available.mockResolvedValueOnce(false);
    screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    await press(getExposed(screen.container, 'Export reports'));
    expect(screen.container.textContent).toContain('Sharing is not available on this phone, so nothing was exported.');
    load.share.mockRejectedValueOnce(new Error('OS share failed'));
    await press(getExposed(screen.container, 'Export reports'));
    expect(screen.container.textContent).toContain('Your reports could not be exported. Try again.');
    expect(load.cleanup).toHaveBeenCalledTimes(1);
    load.share.mockResolvedValueOnce({ action: 'dismissed' });
    await press(getExposed(screen.container, 'Export reports'));
    expect(screen.container.textContent).not.toContain('could not be exported');
    expect(screen.container.textContent).not.toContain('not available on this phone');
  });
});

// #14132: FeatureScreen keys this screen by person,
// organization, chapter and roles, so a change to any of them unmounts the
// screen and mounts a new one. An export still waiting when that happens must
// not share the retired screen's figures, and a copy already written is
// deleted. The earlier test rerendered an unkeyed screen in place.
describe('an export pending across a change of scope', () => {
  const screenKey = () => `person-a|${load.organizationID}|${load.chapterID}|${load.roles.join(',')}`;
  const changes: [string, () => void][] = [
    ['organization', () => { load.organizationID = 'org-b'; }],
    ['chapter', () => { load.chapterID = 'chapter-b'; }],
    ['role', () => { load.roles = ['steward']; }],
  ];

  it.each(changes)('shares nothing when the %s changes while sharing is being checked', async (_name, change) => {
    let release!: (available: boolean) => void;
    load.available.mockReset().mockReturnValueOnce(new Promise<boolean>((resolve) => { release = resolve; }));
    screen = await render(h(LiveLivedInScreen, { key: screenKey(), featureKey: 'numbers' }));
    await press(getExposed(screen.container, 'Export reports'));
    change();
    await screen.rerender(h(LiveLivedInScreen, { key: screenKey(), featureKey: 'numbers' }));
    await act(async () => { release(true); });
    await act(async () => { await Promise.resolve(); });
    expect(load.createFile).not.toHaveBeenCalled();
    expect(load.share).not.toHaveBeenCalled();
  });

  it.each(changes)('deletes the written copy and shares nothing when the %s changes while the file is made', async (_name, change) => {
    let made!: () => void;
    load.createFile.mockReset().mockReturnValueOnce(new Promise((resolve) => {
      made = () => resolve({ uri: 'file://cache/attachments/opaque.csv', write: load.write });
    }));
    screen = await render(h(LiveLivedInScreen, { key: screenKey(), featureKey: 'numbers' }));
    await press(getExposed(screen.container, 'Export reports'));
    change();
    await screen.rerender(h(LiveLivedInScreen, { key: screenKey(), featureKey: 'numbers' }));
    await act(async () => { made(); });
    await act(async () => { await Promise.resolve(); });
    expect(load.share).not.toHaveBeenCalled();
    expect(load.write).not.toHaveBeenCalled();
    expect(load.cleanup).toHaveBeenCalledWith('file://cache/attachments/opaque.csv');
  });

  it('still exports from the new screen once it is open', async () => {
    screen = await render(h(LiveLivedInScreen, { key: screenKey(), featureKey: 'numbers' }));
    load.organizationID = 'org-b';
    await screen.rerender(h(LiveLivedInScreen, { key: screenKey(), featureKey: 'numbers' }));
    await press(getExposed(screen.container, 'Export reports'));
    expect(load.share).toHaveBeenCalledTimes(1);
  });
});

const PLATFORMS: readonly ('ios' | 'android')[] = ['ios', 'android'];
const LANGUAGES: readonly NativeLanguage[] = ['en', 'es'];

describe.each(PLATFORMS)('counted-event export boundary on %s', (platform) => {
  it.each(LANGUAGES)('keeps the CSV byte-identical while personal history is open in %s', async (language) => {
    setPlatform(platform);
    load.language = language;
    const es = language === 'es';
    const control = es ? '¿Cómo se calcula?' : 'How is this counted?';
    const shareLabel = es ? 'Exportar informes' : 'Export reports';
    const activities = es ? 'Actividades protegidas (180 días)' : 'Protected activities (180 days)';
    const recency = es ? 'Días desde tu última participación registrada' : 'Days since your last recorded participation';
    const title = es ? 'Contacto de miembro del comité sobre ti' : 'Committee member contact about you';
    load.report.mockResolvedValue({ state: 'ready', overall: 60, components: [{ id: 'participation', score: 60 }],
      signals: [{ label: 'Days since last activity', value: 0 }, { label: 'Protected activities (180 days)', value: 1234 }] });
    load.rpc.mockReset().mockResolvedValue({ data: { ...page, events: [{ ...contact, notes: 'private note' }] } });
    screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    await press(getExposed(screen.container, shareLabel));
    const before = exportedCsv();
    expect(before).toContain(`report-card.protectedActivities,${activities},,"1,234",`);
    expect(before).toContain(`report-card.daysSinceLastActivity,${recency},,0,`);
    load.write.mockClear();
    await press(getExposed(screen.container, control));
    const text = screen.container.textContent ?? '';
    for (const label of [activities, recency, es ? 'Próximo paso:' : 'Next step:']) expect(text.split(label)).toHaveLength(2);
    expect(text).toContain(`${activities}: 1,234`);
    expect(text).toContain(`${recency}: 0`);
    expect(text).toContain(title);
    expect(text).not.toContain('private note');
    await press(getExposed(screen.container, shareLabel));
    const after = exportedCsv();
    expect(after).toBe(before);
    for (const detail of [title, contact.id, contact.occurredAt, page.readAt, 'private note']) expect(after).not.toContain(detail);
    load.organizationID = 'org-b';
    await screen.rerender(h(LiveLivedInScreen, { featureKey: 'numbers' }));
    expect(screen.container.textContent).not.toContain(title);
  });
});

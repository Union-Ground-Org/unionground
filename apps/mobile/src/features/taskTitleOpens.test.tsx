// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, createElement as h, type PropsWithChildren } from 'react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { stubPlainRequire } from '../testing/plainRequire';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

// The Chapter tasks list these tests began with is retired (#13579 area 3;
// its tasks are My work's Chapter view, ChapterTaskTools). What stays: the
// connected-task editor's chapter term and My reports in the app's language.
const load = vi.hoisted(() => ({
  tasks: vi.fn(), report: vi.fn(), rewards: vi.fn(), workload: vi.fn(), language: 'en' as NativeLanguage,
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: null }>>(),
  chapterRoles: ['steward'], organizationRoles: [] as string[], selectedChapterID: 'chapter-a',
  // Whether the list's screen has focus (another screen pushed over it, or back).
  focused: true,
  // The reader's own time zone (ledger 1492: Overdue counts their day).
  zone: 'America/New_York',
}));
// The survey card and unit editors import the shared draft hook, whose attempt keys come from expo-crypto (#9240 pull request D).
// LiveLivedInScreens' task cards open the shared BottomSheet (#13178), whose
// safe-area and gesture imports need the native runtime; it is proven in
// bottomSheet.screen.test.tsx.
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
// #13175: the staff survey results reached through LiveLivedInScreens draw a Pareto chart with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => load.focused, useNavigation: () => ({ setOptions: () => {} }) }));
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: () => {} }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: load.zone }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  session: { user: { id: 'person-a' }, access_token: 'fixture' }, mode: 'authenticated', organizationID: 'org-a',
  chapterMemberships: [{ selected: true, organizationID: 'org-a', chapterID: load.selectedChapterID }],
  sessionRestricted: false, captureAuthenticatedSessionGuard: () => () => true,
  authorizedRoles: [...load.chapterRoles, ...load.organizationRoles], chapterRoles: load.chapterRoles, organizationRoles: load.organizationRoles,
  dashboard: { member: { id: 'person-a', chapterID: 'chapter-a' } },
  sampleHat: null, liveSampleBackend: false, memberLanguage: load.language,
}) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('./TaskDocumentHandoffProvider', () => ({ useTaskDocumentHandoff: () => ({ active: false, pending: null }) }));
vi.mock('./WorkFilterPresetsCard', async () => ({
  WorkFilterButton: (await import('../testing/uiStandIn')).Button,
  WorkFilterPresetsCard: () => null,
}));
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
// The Mobile CI job installs only apps/mobile; this report-card helper reaches
// root web modules whose shared package is installed only at the repository
// root. The report fixture supplies its normalized scores.
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: (report: unknown) => report }));
vi.mock('../services/livedIn', () => ({
  loadMobileTasksHistory: load.tasks, loadMobileContributions: async () => ({ currentRung: null, totalVerified: 0, recentVerified: 0, rules: [], events: [] }), loadMobileWorkloadHistory: load.workload,
}));

import { LiveLivedInScreen } from './LiveLivedInScreens';


it('applies the organization campaign term to native connected-task copy', () => {
  const source = readFileSync('src/components/ConnectedTaskEditor.tsx', 'utf8');
  expect(source).toContain('const chapterTerm = useMemberChapterLabel(true);');
  expect(source).toContain('const chapterCopy = (text: string): string => nativeChapterText(text, chapterTerm, language);');
  expect(source).toContain('{chapterCopy(copy.openInWork)}');
});

// The screen reads its configuration with a plain require when it opens.
afterAll(stubPlainRequire({ '../lib/config': { mobileConfig: { supabaseUrl: '' } } }));

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount(); screen = null; setPlatform('ios'); load.chapterRoles = ['steward'];
  load.organizationRoles = []; load.selectedChapterID = 'chapter-a'; load.focused = true;
});
it('loads and retries My reports in the saved Spanish', async () => {
  load.language = 'es';
  let rejectWorkload!: (error: Error) => void;
  load.workload.mockReset()
    .mockReturnValueOnce(new Promise((_, reject) => { rejectWorkload = reject; }))
    .mockResolvedValue({ logs: [] });
  load.report.mockResolvedValue({ state: 'ready', overall: 83, components: [] });
  screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
  expect(screen.container.textContent).toContain('Cargando tus informes');
  expect(screen.container.textContent).toContain('Obteniendo tu historial más reciente.');
  await act(async () => rejectWorkload(new Error('offline')));
  expect(screen.container.textContent).toContain('No se pudieron actualizar tus informes.');
  await press(getExposed(screen.container, 'Reintentar'));
  expect(load.workload).toHaveBeenCalledTimes(2);
  expect(screen.container.textContent).toContain('Reporte de participación');
});

describe('My reports in the saved app language', () => {
  it.each<{
    language: NativeLanguage; device: string; title: string; card: string;
    participation: string; workload: string; boundary: string; scope: string; summary: string; count: string;
  }>([
    {
      language: 'es', device: 'en-US', title: 'Mis informes', card: 'Reporte de participación',
      participation: 'CONTRIBUCIONES', workload: 'CARGA DE TRABAJO',
      boundary: 'Solo tu propia actividad. La cantidad de asuntos nunca reduce esta puntuación.',
      scope: 'Tu actividad · todo el historial conservado',
      summary: 'Cada cifra indica de quién es la actividad y qué período abarca.',
      count: 'Pendientes y por hacer en el registro: 3',
    },
    {
      language: 'en', device: 'es-US', title: 'My reports', card: 'Participation report card',
      participation: 'CONTRIBUTIONS', workload: 'WORKLOAD',
      boundary: 'Your own activity only. Issue volume never lowers this score.',
      scope: 'Yours · all retained history',
      summary: 'Each figure says whose activity it counts and over what period.',
      count: '3 pending items and to-dos',
    },
  ])('shows $language reports even when the device uses $device', async (expected) => {
    load.language = expected.language;
    const options = new Intl.DateTimeFormat().resolvedOptions();
    const deviceLocale = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ ...options, locale: expected.device });
    load.report.mockResolvedValue({ state: 'ready', overall: 83, components: [{ id: 'participation', score: 89 }] });
    load.rewards.mockResolvedValue({ summary: { totalPoints: 9 }, events: [] });
    load.workload.mockResolvedValue({ logs: [{ pending: 1, todos: 2, loggedOn: '2026-11-20' }] });
    try {
      screen = await render(h(LiveLivedInScreen, { featureKey: 'numbers' }));
      const text = screen.container.textContent ?? '';
      expect.soft(getExposed(screen.container, expected.title)).toBeTruthy();
      expect.soft(text).toContain(expected.card);
      expect.soft(text).toContain(expected.boundary);
      expect.soft(text).toContain(expected.summary);
      expect.soft(text).toContain(expected.participation);
      expect.soft(text).toContain(expected.workload);
      expect.soft(text).toContain(expected.count);
      expect.soft(text.split(expected.scope)).toHaveLength(3);
      expect.soft(text).toContain('83/100');
      // Record 12818: a report card part is its label and score over a 0-100 track, not "Label: 89".
      expect(text).toMatch(/Particip(ation|ación)89/);
    } finally {
      deviceLocale.mockRestore();
    }
  });
});

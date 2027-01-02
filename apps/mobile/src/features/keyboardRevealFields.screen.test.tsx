// @vitest-environment jsdom
import { act, createElement as h, type PropsWithChildren } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { stubPlainRequire } from '../testing/plainRequire';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { getExposed, press, render, setPlatform, type as typeText, type Rendered } from '../testing/reactNativeStandIn';
import { blurField, focusField, keyboardReveal, lastRevealedBlock, lastRevealTarget, resetKeyboardReveal, RevealPage } from '../testing/keyboardRevealStandIn';
import type { LivedInEvent, LivedInTask, scanMobileEventCheckin } from '../services/livedIn';

// UX-UNIONGROUND-NATIVE-CHAPTER-TASKS-KEYBOARD-COVERS-SAVE-CURRENT-FILTER-20261130:
// iOS lifts only the focused field above the keyboard. On Chapter tasks each
// field that has a button under it now asks the page to lift both, mounted on
// the shared stand-in with the screen's real components.
const load = vi.hoisted(() => ({
  tasks: vi.fn(), events: vi.fn(), editable: vi.fn(), report: vi.fn(), rewards: vi.fn(), workload: vi.fn(), language: 'en' as NativeLanguage,
  rpc: vi.fn<(name: string, args?: { p_fields: Record<string, unknown> }) => Promise<{ data: unknown; error: null }>>(),
  scan: vi.fn<typeof scanMobileEventCheckin>(),
  scanRefusal: vi.fn<(_error: unknown) => string>(() => 'refused'),
  announceScan: vi.fn<(_copy: string) => () => void>(() => () => {}),
  chapterRoles: ['steward'], organizationRoles: [] as string[], selectedChapterID: 'chapter-a',
}));
// The survey card and unit editors import the shared draft hook, whose attempt keys come from expo-crypto (#9240 pull request D).
// LiveLivedInScreens' task cards open the shared BottomSheet (#13178), whose
// safe-area and gesture imports need the native runtime; it is proven in
// bottomSheet.screen.test.tsx.
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
// As in the app, the page's keyboard reveal reaches only what the Screen
// holds: a hook that runs in the component rendering the Screen gets the inert
// default (#11076). The scroll is executed in keyboardRevealBlocks.test.ts.
// #13175: the staff survey results reached through LiveLivedInScreens draw a Pareto chart with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', async () => (await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen);
// The record-actions sheet opens an existing task; its read is stubbed here.
type TaskEditingModule = typeof import('../services/taskEditing');
vi.mock('../services/taskEditing', async (original) => ({ ...await original<TaskEditingModule>(), loadEditableTask: load.editable }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }), useRouter: () => ({ back: vi.fn() }), Redirect: () => null }));
// #13579 area 3: the Saved filters page draws inside the pinned header.
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: PropsWithChildren) => children }));
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: () => {} }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
  session: { user: { id: 'person-a' }, access_token: 'fixture' }, mode: 'authenticated', organizationID: 'org-a',
  chapterMemberships: [{ selected: true, organizationID: 'org-a', chapterID: load.selectedChapterID }],
  sessionRestricted: false, captureAuthenticatedSessionGuard: () => () => true,
  authorizedRoles: [...load.chapterRoles, ...load.organizationRoles], chapterRoles: load.chapterRoles, organizationRoles: load.organizationRoles,
  dashboard: { member: { id: 'person-a', chapterID: 'chapter-a' } },
  sampleHat: null, liveSampleBackend: false, memberLanguage: load.language,
}) };
});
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
vi.mock('../lib/announce', () => ({
  useAccessibilityAnnouncementQueue: (scope: string) => scope === 'events-desk-scan' ? load.announceScan : vi.fn(),
}));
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
  loadMobileTasksHistory: load.tasks, loadMobileEventsHistory: load.events,
  setMobileEventRsvp: vi.fn(), checkInMobileEvent: vi.fn(), scanMobileEventCheckin: load.scan,
  describeEventActionRefusal: () => 'refused', scanCheckinRefusalCopy: load.scanRefusal, prepareAuthorizedEventCalendarExport: vi.fn(), loadMobileRewardsHistory: load.rewards, loadMobileWorkloadHistory: load.workload,
}));

import { LiveLivedInScreen } from './LiveLivedInScreens';
import { ChapterTasksRoute } from './ChapterTaskTools';
import { ConnectedTaskEditor } from '../components/ConnectedTaskEditor';

const task: LivedInTask = {
  id: 'task-1', identifier: 'TV-TRANSPORT-FACILITIES-25', title: 'Prepare the campaign agenda', description: '',
  status: 'open', priority: 'normal', workstream: 'Campaign work', assignee: 'Unassigned',
  startDate: null, dueDate: null, progress: 0, blocked: false, milestone: false,
};

// The screen reads its configuration with a plain require when it opens.
afterAll(stubPlainRequire({ '../lib/config': { mobileConfig: { supabaseUrl: 'https://backend.example' } } }));

let screen: Rendered | null = null;
beforeEach(() => resetKeyboardReveal());
afterEach(async () => {
  await screen?.unmount(); screen = null; setPlatform('ios'); load.chapterRoles = ['steward'];
  load.organizationRoles = []; load.selectedChapterID = 'chapter-a';
});

// #13579 area 3: the Chapter tasks screen is retired; its filter is the Saved
// filters page, opened from My work's Display sheet under Chapter.
describe.each<'ios' | 'android'>(['ios', 'android'])('Saved filters on %s', (os) => {
  it.each<[NativeLanguage, string, string]>([['en', 'Filter tasks', 'Reset filter'], ['es', 'Filtrar tareas', 'Borrar filtro']])(
    'lifts the task filter with Reset filter in %s', async (language, filter, reset) => {
      setPlatform(os);
      load.language = language;
      screen = await render(h(ChapterTasksRoute, { view: 'filters' }));
      const field = getExposed(screen.container, filter);
      await focusField(field);
      const block = lastRevealedBlock();
      const target = lastRevealTarget();
      expect(block.contains(field)).toBe(true);
      expect(block.contains(getExposed(screen.container, reset))).toBe(true);
      await blurField(field);
      expect(keyboardReveal.release).toHaveBeenCalledExactlyOnceWith(target);
    },
  );


});

// The same flaw on Meetings: a check-in code field sat above its Check in or
// Scan check-in button, and iOS lifted only the field.
describe.each<'ios' | 'android'>(['ios', 'android'])('Meetings check-in on %s', (os) => {
  const meeting: LivedInEvent = {
    id: 'event-1', chapterID: 'chapter-a', title: 'Campaign meeting', summary: '', startsAt: new Date(Date.now() + 60 * 60 * 1_000).toISOString(),
    location: 'Hall', cancelled: false, cancellationReason: null, rsvp: null, checkedInAt: null, checkInOffered: true, eventKind: 'meeting',
  };

  it.each<[NativeLanguage, string, string]>([
    ['en', 'Check-in code for Campaign meeting', 'Check in'],
    ['es', 'Código de asistencia para Campaign meeting', 'Registrar asistencia'],
  ])('lifts a worker check-in code with Check in in %s', async (language, codeLabel, checkIn) => {
    setPlatform(os);
    load.language = language;
    load.events.mockResolvedValue([meeting]);
    screen = await render(h(LiveLivedInScreen, { featureKey: 'events' }));
    const field = getExposed(screen.container, codeLabel);
    await focusField(field);
    const block = lastRevealedBlock();
    const target = lastRevealTarget();
    expect(block.contains(field)).toBe(true);
    expect(block.contains(getExposed(screen.container, checkIn))).toBe(true);
    await blurField(field);
    expect(keyboardReveal.release).toHaveBeenCalledExactlyOnceWith(target);
  });

  it.each<[NativeLanguage, string, string]>([
    ['en', 'Worker check-in code for Campaign meeting', 'Check in'],
    ['es', 'Código de asistencia del trabajador para Campaign meeting', 'Registrar asistencia'],
  ])('lifts a committee member scan code with Check in on the staff desk in %s', async (language, codeLabel, scan) => {
    setPlatform(os);
    load.language = language;
    load.chapterRoles = ['steward'];
    load.events.mockResolvedValue([meeting]);
    screen = await render(h(LiveLivedInScreen, { featureKey: 'events-desk' }));
    const field = getExposed(screen.container, codeLabel);
    await focusField(field);
    const block = lastRevealedBlock();
    const target = lastRevealTarget();
    expect(block.contains(field)).toBe(true);
    expect(block.contains(getExposed(screen.container, scan))).toBe(true);
    // Each row lifts its own block, not a neighbour's.
    await blurField(field);
    expect(keyboardReveal.release).toHaveBeenCalledExactlyOnceWith(target);
  });
  if (os === 'ios') it('speaks the same Spanish refusal the Meetings desk displays', async () => {
    setPlatform(os);
    load.language = 'es';
    load.events.mockResolvedValue([meeting]);
    const refusal = { code: '22023', details: 'checkin_not_offered' };
    load.scan.mockRejectedValueOnce(refusal);
    load.scanRefusal.mockReturnValueOnce('This meeting has no check-in.');
    load.announceScan.mockClear();
    screen = await render(h(LiveLivedInScreen, { featureKey: 'events-desk' }));
    await typeText(getExposed(screen.container, 'Código de asistencia del trabajador para Campaign meeting'), 'ABC123');
    await press(getExposed(screen.container, 'Registrar asistencia'));
    const expected = 'Esta reunión no tiene registro de asistencia.';
    expect(screen.container.textContent).toContain(expected);
    expect(load.scanRefusal).toHaveBeenCalledWith(refusal);
    expect(load.announceScan).toHaveBeenCalledExactlyOnceWith(expected);
  });
});

// The same editor also opens inside the record-actions sheet (a Modal with its
// own ScrollView) under a page that has a reveal: there the due date must not
// scroll the page behind the sheet (#11076).
describe.each<'ios' | 'android'>(['ios', 'android'])('the task editor in the record-actions sheet on %s', (os) => {
  async function openEditor(liftAboveKeyboard: boolean) {
    setPlatform(os);
    load.language = 'en';
    load.editable.mockResolvedValue({ id: 'task-1', title: 'Prepare the campaign agenda', assigneeId: null, assigneeName: '', startDate: null, dueDate: null, updatedAt: '2026-11-29T09:00:00Z' });
    load.rpc.mockReset();
    load.rpc.mockImplementation(async (name: string) => {
      if (name === 'list_chapter_task_assignees') return { data: [], error: null };
      throw new Error(`Unexpected RPC: ${name}`);
    });
    screen = await render(h(RevealPage, null, h(ConnectedTaskEditor, { taskId: 'task-1', language: 'en', liftAboveKeyboard })));
    await act(async () => { await Promise.resolve(); });
    return getExposed(screen.container, 'Due date (YYYY-MM-DD)');
  }

  it('leaves the page behind the sheet alone when the due date is focused', async () => {
    const due = await openEditor(false);
    expect(getExposed(screen!.container, 'Save task')).toBeTruthy();
    await focusField(due);
    await blurField(due);
    expect(keyboardReveal.reveal).not.toHaveBeenCalled();
    expect(keyboardReveal.release).not.toHaveBeenCalled();
  });

  it('lifts the due date with Save task when its caller puts it on the page', async () => {
    const due = await openEditor(true);
    await focusField(due);
    const block = lastRevealedBlock();
    expect(block.contains(due)).toBe(true);
    expect(block.contains(getExposed(screen!.container, 'Save task'))).toBe(true);
  });
});


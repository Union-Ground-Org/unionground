// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { nativeUiText } from '../lib/nativeUiCopy';
import { stubPlainRequire } from '../testing/plainRequire';
import { noteResumeDraftReadFailure } from '../lib/resumeDraftHolder';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import {
  boot, harnessApp, leaveChapter, leaveOrganization, mfa, otherAccount, refuseRead, restore, signIn, signOut, unconfirmReads, type StaffKind,
} from '../testing/retainedDraftHarness';

//  pull request D (design R-9240D, row D): the workload entry, the unit
// configuration editor and the survey answers keep unsent work through a
// foreground session check on the shared draft hook (src/lib/retainedDraft.ts),
// as the learning editor does (learning/learningEditorResume.screen.test.tsx).
// The host unmounts each screen through the check, as FeatureScreen's
// dashboard gate does, so every return is a remount with fresh reads. Each
// case runs on iPhone and Android; the organization's workload form and the
// survey also run for a chapterless officer.

type Raw = Record<string, unknown>;
type Platform = 'ios' | 'android';
// A named move of the session check: the case label and the harness transition.
type Move = [string, () => void];
type MemberSurveysModule = typeof import('../lib/memberSurveysShared');
type ReadDeadlineModule = typeof import('../lib/readDeadline');
type Gate = { promise: Promise<void>; open: () => void };
const gates: Gate[] = [];
const gate = (): Gate => {
  let open!: () => void;
  const promise = new Promise<void>((done) => { open = done; });
  const made: Gate = { promise, open };
  gates.push(made);
  return made;
};

const server = vi.hoisted(() => ({
  units: [] as { id: string; name: string }[],
  legacy: false,
  // The unit's form: its version and settings revision are the entry's basis.
  formVersion: 1,
  settingsRevision: 'revision-1',
  organizationVersion: 0,
  chapterVersion: 1,
  unitVersion: 1,
  chapterOverrides: {} as Raw,
  unitOverrides: {} as Raw,
  surveyAnswers: null as Raw | null,
  surveyTitle: 'Shift survey',
  // Record 14723: the organization survey's closing time and the reader's group clock.
  surveyClosesAt: null as string | null,
  viewerZone: 'America/New_York',
  surveySubmitted: false,
  surveyCheckbox: false,
  surveyLong: false,
  surveyWaived: false,
  quarterlyRequired: false,
  chapterSurveyOpen: false,
  chapterSurveyReadFails: false,
  chapterTerm: undefined as string | undefined,
  chapterSurveyClosed: false,
  chapterSurveyAnswer: null as string | null,
  readGate: null as Promise<void> | null,
  writeGate: null as Promise<void> | null,
  refuseNextRead: false,
  // Only the organization form's read is refused, once.
  refuseForm: false,
  failNext: null as unknown,
  workloadWrites: [] as Raw[],
  // #16114: the person's newest entry before a save, and the look for one whose answer was lost.
  newestLog: vi.fn<() => Promise<string | null>>(),
  findEntry: vi.fn<(sent: { values: Raw; status: string }, after: string | null) => Promise<{ day: string } | null>>(),
  settingsWrites: [] as Raw[],
  surveyWrites: [] as Raw[],
  surveyReportRpc: vi.fn<(name: string, args: Raw) => { data: unknown; error: unknown }>(),
  attempts: 0,
  // #15068: a shorter read deadline for the slow-write rows only.
  deadlineMs: null as number | null,
}));

const refusal = () => Object.assign(new Error('permission denied'), { code: '42501' });
const read = async () => {
  if (server.readGate) await server.readGate;
  if (server.refuseNextRead) { server.refuseNextRead = false; throw refusal(); }
};
const write = async () => {
  if (server.writeGate) await server.writeGate;
  if (server.failNext) { const error = server.failNext; server.failNext = null; throw error; }
};

// #13175: the Pareto chart on this screen draws with react-native-svg.
// LiveLivedInScreens' task cards open the shared BottomSheet (#13178), whose
// safe-area and gesture imports need the native runtime; it is proven in
// bottomSheet.screen.test.tsx.
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../lib/readDeadline', async (original) => {
  const actual = await original<ReadDeadlineModule>();
  return { ...actual, withReadDeadline: <T,>(request: Promise<T>, ms?: number) => actual.withReadDeadline(request, server.deadlineMs ?? ms) };
});
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', async () => (await import('../testing/retainedDraftHarness')).appProviderStandIn);
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }), useRouter: () => ({ push: vi.fn() }) }));
// Attempt keys only need to differ from each other.
vi.mock('expo-crypto', () => ({ randomUUID: () => { server.attempts += 1; return `attempt-${server.attempts}`; } }));
vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn(async () => null), setItemAsync: vi.fn(async () => undefined), deleteItemAsync: vi.fn(async () => undefined) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: () => {} }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: server.viewerZone, resolvedViewerZone: server.viewerZone, zones: { released: true } }) }));
vi.mock('./TaskDocumentHandoffProvider', () => ({ useTaskDocumentHandoff: () => ({ active: false, pending: null }) }));
vi.mock('./WorkFilterPresetsCard', () => ({ WorkFilterButton: () => null, WorkFilterPresetsCard: () => null }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null, NativeCoachMark: () => null, NativeOrgStartGuide: () => null }));
vi.mock('./RightsResumeReading', () => ({ ContinueReadingCard: () => null, RightsReadingSections: () => null, rightsBookmarks: {}, useRightsBookmark: () => null, useRightsReadingScope: () => null }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../components/AskCompassButton', () => ({ AskCompassButton: () => null }));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: () => null }));
vi.mock('../components/QuarterlySurveyGate', () => ({ QuarterlySurveyGate: () => null }));
vi.mock('./ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => null }));
vi.mock('./learning/LearningContentManager', () => ({ LearningContentManager: () => null }));
vi.mock('./learning/LearningLibrarySection', () => ({ LearningLibrarySection: () => null }));
vi.mock('./CaseRowTopicCards', () => ({ ChapterCaseRowTopicCard: () => null }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => null }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn(), queueAccessibilityAnnouncement: vi.fn() }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn(), warning: vi.fn() } }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => ({
    rpc: (name: string, args: Raw) => ({ abortSignal: () => server.surveyReportRpc(name, args) }),
  }), session?.user?.id ?? 'nobody'),
  getSupabaseClient: () => null,
  loadMobileMemberReportCard: vi.fn(),
}));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(), isCalendarExportAvailable: () => false }));
// The Mobile CI job installs only apps/mobile; this report-card helper reaches
// root web modules and is not on these screens' path.
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
vi.mock('../services/livedIn', () => ({}));

// The unit, organization and survey RPCs, answered as the server answers them:
// unit settings saves are version-guarded, a workload save inserts a new entry
// with no key, and a survey save replaces the person's own session.
vi.mock('../services/unitSettings', async () => {
  const harness = await import('../testing/retainedDraftHarness');
  const app = harness.harnessApp;
  const field = { key: 'cases', label: 'Issues', kind: 'category', type: 'number', visible: true, required: false, retired: false, summary: 'sum', unit: '', options: [] as string[] };
  const definition = (title: string) => ({ title, period: 'week', statuses: ['logged'], fields: [field] });
  const base = { workload: [{ key: 'cases', label: 'Issues', visible: true }], forms: ['grievance'], templates: [] as string[], capabilities: {} };
  const place = () => ({ actorId: app().dashboard?.member.id ?? 'nobody', chapterId: app().dashboard?.member.chapterID ?? null, organizationId: app().organizationID ?? 'none' });
  const context = (selected: string | null) => {
    const unitId = selected ?? (server.units.length === 1 ? server.units[0]!.id : null);
    return { ...place(), legacy: server.legacy, units: server.units, unitId, needsChoice: !unitId, canManage: true,
      effective: unitId ? { ...base, configuration: { ...place(), unitId, unitName: unitId, version: server.formVersion, settingsRevision: server.settingsRevision, definition: definition(`Workload for ${unitId}`) } } : null };
  };
  const workspace = (unitId: string | null) => ({ actorId: place().actorId, chapterId: place().chapterId, units: server.units, unitId, canSetChapter: true,
    defaults: base, organizationDefaults: base, chapterOverrides: server.chapterOverrides, effective: base, overrides: server.unitOverrides, allowed: { forms: true },
    chapterVersion: server.chapterVersion, unitVersion: server.unitVersion, formChoices: [{ key: 'grievance', labelEn: 'Issue', labelEs: 'Asunto' }], templateChoices: [], audit: [] });
  const conflict = () => postgrest(409, 'PT409', 'settings changed; reload');
  return {
    loadNativeUnitSettings: async (selected: string | null = null) => { await read(); return context(selected); },
    loadNativeUnitEditor: async (_chapter: string, unitId: string | null) => { await read(); return workspace(unitId); },
    loadNativeOrganizationWorkload: async () => {
      await read();
      if (server.refuseForm) { server.refuseForm = false; throw refusal(); }
      return { organizationId: app().organizationID, version: server.organizationVersion, definition: definition('Workplace log') }; },
    newestOwnWorkloadTime: () => server.newestLog(),
    findOwnWorkloadEntry: (_user: unknown, sent: { values: Raw; status: string }, after: string | null) => server.findEntry(sent, after),
    saveNativeUnitWorkload: async (_writer: unknown, unit: { unitId: string | null; effective: { configuration: { version: number; settingsRevision: string } } }, values: Raw, status: string) => {
      server.workloadWrites.push({ unit: unit.unitId, version: unit.effective.configuration.version, values, status });
      await write();
    },
    saveNativeOrganizationWorkload: async (_writer: unknown, form: { version: number }, values: Raw, status: string) => {
      server.workloadWrites.push({ unit: null, version: form.version, values, status });
      await write();
    },
    saveNativeChapterUnitSettings: async (_writer: unknown, current: { chapterVersion: number }, values: Raw, allowed: Raw) => {
      server.settingsWrites.push({ unit: null, expected: current.chapterVersion, values, allowed });
      await write();
      if (current.chapterVersion !== server.chapterVersion) throw conflict();
      server.chapterOverrides = values; server.chapterVersion += 1;
      return workspace(null);
    },
    saveNativeUnitOverrides: async (_writer: unknown, current: { unitId: string | null; unitVersion: number }, values: Raw) => {
      server.settingsWrites.push({ unit: current.unitId, expected: current.unitVersion, values });
      await write();
      if (current.unitVersion !== server.unitVersion) throw conflict();
      server.unitOverrides = values; server.unitVersion += 1;
      return workspace(current.unitId);
    },
  };
});
vi.mock('../services/memberSurveys', async () => {
  const { normalizeMemberSurveySnapshot } = await vi.importActual<MemberSurveysModule>('../lib/memberSurveysShared');
  const session = () => server.surveyAnswers === null ? null
    : { id: 'session-1', status: server.surveySubmitted ? 'submitted' : 'in_progress', updatedAt: null, submittedAt: null, answers: server.surveyAnswers };
  return {
    loadMobileMemberSurveys: async () => {
      await read();
      const quarterlyGate = server.quarterlyRequired ? { surveyId: 'survey-1', periodKey: '2026-Q4', required: true, completed: false } : null;
      return normalizeMemberSurveySnapshot({ quarterlyGate, surveys: [{ id: 'survey-1', title: server.surveyTitle, description: null,
        floorWaived: server.surveyWaived,
        cadence: quarterlyGate ? 'quarterly' : 'one_off', periodKey: quarterlyGate?.periodKey ?? null,
        opensAt: null, closesAt: server.surveyClosesAt, session: session(), questions: server.surveyLong
          // Record 14904: twelve questions of four choices, past the fold.
          ? Array.from({ length: 12 }, (_, index) => ({ id: `long-${index + 1}`, sortIndex: index + 1, type: 'radio', label: `Long question ${index + 1}`, required: false,
            options: ['A', 'B', 'C', 'D'].map((letter) => ({ value: `${index + 1}${letter}`, label: `Answer ${index + 1}${letter}` })) }))
          : server.surveyCheckbox
          ? [{ id: 'q2', sortIndex: 1, type: 'checkbox', label: 'Shift choices', required: false, maxSelections: 1,
            options: [{ value: 'day', label: 'Day' }, { value: 'night', label: 'Night' }] }]
          : [{ id: 'q1', sortIndex: 1, type: 'text', label: 'Your idea', required: false, options: [] }] }] });
    },
    saveMobileSurveySession: async (_writer: unknown, surveyID: string, answers: Raw) => {
      server.surveyWrites.push({ kind: 'save', surveyID, answers });
      await write();
      server.surveyAnswers = answers;
    },
    submitMobileSurveySession: async (_writer: unknown, surveyID: string, answers: Raw) => {
      server.surveyWrites.push({ kind: 'submit', surveyID, answers });
      await write();
      server.surveyAnswers = answers; server.surveySubmitted = true;
    },
  };
});
vi.mock(import('../services/memberSwitches'), async (original) => {
  const switches = await original();
  return { ...switches, useMemberChapterLabel: (active: boolean) => active ? server.chapterTerm : undefined };
});
vi.mock('../services/chapterSurveys', async () => {
  const { normalizeMemberSurveySnapshot } = await vi.importActual<MemberSurveysModule>('../lib/memberSurveysShared');
  return {
    CHAPTER_SURVEY_QUESTION: 'campaign-choice',
    loadMobileChapterSurveys: async () => {
      if (server.chapterSurveyReadFails) throw new Error('Campaign survey read failed');
      return server.chapterSurveyOpen ? normalizeMemberSurveySnapshot({ surveys: [{
        id: 'chapter-survey', title: 'Encuesta de horarios', closesAt: '2099-04-15T00:00:00Z',
        closed: server.chapterSurveyClosed,
        session: server.chapterSurveyAnswer
          ? { id: 'chapter-survey', status: 'submitted', answers: { 'campaign-choice': server.chapterSurveyAnswer } } : null,
        questions: [{ id: 'campaign-choice', type: 'radio', label: 'Elige una respuesta', required: true,
          options: [{ value: 'morning', label: 'Por la mañana' }, { value: 'evening', label: 'Por la noche' }] }],
      }] }).surveys : [];
    },
    submitMobileChapterSurvey: async (_writer: unknown, _survey: unknown, optionID: string) => {
      await write();
      server.chapterSurveyAnswer = optionID;
    },
  };
});

const { NativeUnitSettingsEditor, NativeUnitWorkloadEntry } = await import('./NativeUnitSettings');
const { attachBusinessRpcProvenance } = await import('../services/businessWriters');
const { WriterSessionChanged } = await import('../../../../src/lib/sessionBoundWriter.js');
// A refusal as businessRpc throws it: PostgREST's own body (code, message,
// details, hint) with the answer's HTTP status recorded beside it.
const postgrest = (status: number, code: string, message: string, details: string | null = null): unknown =>
  attachBusinessRpcProvenance({ code, message, details, hint: null }, status);
// Any other body, with the status the answer carried.
const answered = (status: number, body: Record<string, unknown>): unknown => attachBusinessRpcProvenance(body, status);
const { LiveSurveyHistory } = await import('./LiveLivedInScreens');
const { useApp } = await import('../state/AppProvider');
afterAll(stubPlainRequire({ '../lib/config': { mobileConfig: { supabaseUrl: '' } } }));

type View = 'workload' | 'editor' | 'survey';
// The host shows the screen only while signed in with a dashboard, as
// FeatureScreen's dashboard gate does.
function Host({ view }: { view: View }) {
  const { mode, dashboard } = useApp();
  if (mode !== 'authenticated' || !dashboard) return null;
  return view === 'workload' ? h(NativeUnitWorkloadEntry, { folded, onSaved: savedAgain }) : view === 'editor' ? h(NativeUnitSettingsEditor, {}) : h(LiveSurveyHistory);
}

const UNCERTAIN = 'We could not confirm this entry was saved.';
const FORM_STALE = 'This form changed while you were away. Your entry is kept here; discard it to use the new form.';
const RELOAD = 'Your settings or access may have changed. Reload before saving again.';
const SETTINGS_STALE = 'These settings changed while you were away. Your changes are kept here, but they cannot be saved over the new settings.';
const SETTINGS_UNCONFIRMED = 'Unit settings could not be confirmed. Check your connection and save again. Your changes are still here.';
const SURVEY_STALE = 'Your saved answers changed while you were away. Your unsaved answers are kept here.';
const SUBMITTED_ELSEWHERE = 'This survey was submitted elsewhere. Your unsaved answers are kept here until you discard them.';

let screen: Rendered | null = null;
let view: View = 'workload';
// The Workload log shows the entry folded behind "Log this week" (#12813).
let folded = false;
const savedAgain = vi.fn<() => void>();
const flush = async () => { await act(async () => { for (let turn = 0; turn < 12; turn += 1) await Promise.resolve(); }); };
async function open(next: View): Promise<Rendered> {
  view = next;
  screen = await render(h(Host, { view }));
  await flush();
  return screen;
}
async function rerender(): Promise<void> { await screen!.rerender(h(Host, { view })); await flush(); }
const text = () => screen!.container.textContent ?? '';
const field = (label: string | RegExp) => getExposed(screen!.container, label) as HTMLInputElement;
const shows = (name: string) => exposedNames(screen!.container).includes(name);
// The session check: the host unmounts the screen, then the reads come back.
async function leave(): Promise<void> { boot(); await rerender(); }
async function resume(): Promise<void> { await leave(); restore(); await rerender(); }

beforeEach(() => {
  signIn('chapter');
  server.surveyReportRpc.mockReset();
  server.newestLog.mockReset().mockResolvedValue(null); server.findEntry.mockReset().mockResolvedValue(null);
  Object.assign(server, {
    units: [{ id: 'north', name: 'North' }], legacy: false, formVersion: 1, settingsRevision: 'revision-1', organizationVersion: 0,
    chapterVersion: 1, unitVersion: 1, chapterOverrides: {}, unitOverrides: {}, surveyAnswers: null, surveyTitle: 'Shift survey', surveyClosesAt: null, viewerZone: 'America/New_York', surveySubmitted: false,
    quarterlyRequired: false, surveyCheckbox: false, surveyLong: false, surveyWaived: false, chapterSurveyOpen: false, chapterSurveyReadFails: false, chapterTerm: undefined, chapterSurveyClosed: false, chapterSurveyAnswer: null,
    readGate: null, writeGate: null, refuseNextRead: false, refuseForm: false, failNext: null, workloadWrites: [], settingsWrites: [], surveyWrites: [], attempts: 0, deadlineMs: null,
  });
});
afterEach(async () => {
  folded = false;
  for (const held of gates.splice(0)) held.open();
  await screen?.unmount(); screen = null;
  setPlatform('ios');
});

it.each<['en' | 'es', string, string, string, string]>([
  ['en', 'Survey results', '60 submissions', 'View results for Scheduling survey', 'Withheld for privacy'],
  ['es', 'Resultados de las encuestas', '60 respuestas enviadas', 'Ver resultados de Scheduling survey', 'Oculto por privacidad'],
])('opens staff survey results on Android and honours withholding in %s', async (language, results, submissions, openReport, withheld) => {
  setPlatform('android');
  signIn('chapterless');
  harnessApp().memberLanguage = language;
  server.surveyReportRpc.mockImplementation((name) => ({ error: null, data: name === 'get_staff_engagement_surveys' ? {
    surveys: [{ id: 'staff-survey', title: 'Scheduling survey', status: 'closed', coverage: {}, reviewLane: { responseCount: 60 }, questions: [] }], nextCursor: null,
  } : {
    surveyId: 'staff-survey', privacyMinResponses: 35, available: true, responseCount: 60,
    questions: [
      { id: 'schedule', label: 'Preferred shift', type: 'radio', withheld: false, answered: 60, distribution: [{ value: 'Day', count: 60 }] },
      { id: 'confirm', label: 'Confirm the change', type: 'yes_no', withheld: false, answered: 60, distribution: [{ value: 'yes', count: 34 }, { value: 'no', count: 26 }] },
      { id: 'worksite', label: 'Worksite', type: 'radio', withheld: false, answered: 32, distribution: [{ value: 'Main campus', count: 32 }] },
      { id: 'hidden', label: 'Protected question', type: 'radio', withheld: true, answered: 32, distribution: [{ value: 'Hidden answer', count: 32 }] },
      { id: 'legacy', label: 'Legacy question', type: 'radio', answered: 60, distribution: [{ value: 'Unconfirmed release', count: 60 }] },
      { id: 'comments', label: 'Comments', type: 'paragraph', withheld: false, answered: 60, distribution: [{ value: 'Private comment', count: 27 }] },
    ],
  } }));
  await open('survey');
  await press(getExposed(screen!.container, results));
  await flush();
  expect(text()).toContain(submissions);
  await press(getExposed(screen!.container, openReport));
  await flush();
  expect(text()).toContain('Preferred shift');
  expect(text()).toContain('Day');
  expect(text()).toContain(language === 'es' ? 'Sí · 34' : 'Yes · 34');
  expect(text()).toContain('No · 26');
  expect(text()).toContain('Main campus · 32');
  expect(text()).toContain(withheld);
  expect(text()).not.toContain('Hidden answer');
  expect(text()).not.toContain('Unconfirmed release');
  expect(text()).not.toContain('Private comment');
  expect(server.surveyReportRpc).toHaveBeenLastCalledWith('get_organization_survey_report', { p_survey_id: 'staff-survey' });
});

it('keeps the survey results entry closed to staff who have campaign scope only', async () => {
  await open('survey');
  expect(shows('Survey results')).toBe(false);
  expect(server.surveyReportRpc).not.toHaveBeenCalled();
});

it.each<'scale' | 'rating'>(['scale', 'rating'])('combines equivalent default %s answers without changing custom or withheld results', async (type) => {
  signIn('chapterless');
  const distribution = [{ value: 5, count: 12 }, { value: '5', count: 8 }, { value: 4, count: 10 }];
  server.surveyReportRpc.mockImplementation((name) => ({ error: null, data: name === 'get_staff_engagement_surveys' ? {
    surveys: [{ id: 'older', title: 'Older survey', status: 'closed', coverage: {}, reviewLane: { responseCount: 30 }, questions: [
      { id: 'default', type, options: [] }, { id: 'custom', type, options: [4, 5, '5'] }, { id: 'hidden', type, options: [] },
    ] }], nextCursor: null,
  } : {
    surveyId: 'older', available: true, privacyMinResponses: 25, responseCount: 30,
    questions: [
      { id: 'default', label: 'Default choices', type, withheld: false, answered: 30, distribution },
      { id: 'custom', label: 'Custom choices', type, withheld: false, answered: 30, distribution },
      { id: 'hidden', label: 'Protected choices', type, withheld: true, answered: 17, distribution: [{ value: '5', count: 17 }] },
    ],
  } }));
  await open('survey');
  await press(getExposed(screen!.container, 'Survey results'));
  await flush();
  await press(getExposed(screen!.container, 'View results for Older survey'));
  await flush();
  expect(text().match(/5 · 20/g)).toHaveLength(1);
  expect(text().match(/5 · 12/g)).toHaveLength(1);
  expect(text().match(/5 · 8/g)).toHaveLength(1);
  expect(text()).toContain('Withheld for privacy');
  expect(text()).not.toContain('5 · 17');
});

it.each<['en' | 'es', 'ios' | 'android', string]>([
  ['en', 'ios', 'This survey may show results when fewer than 25 people have answered.'],
  ['es', 'android', 'Esta encuesta puede mostrar resultados cuando menos de 25 personas han respondido.'],
])('tells respondents about a waived minimum in %s on %s', async (language, platform, notice) => {
  setPlatform(platform);
  harnessApp().memberLanguage = language;
  server.surveyWaived = true;
  await open('survey');
  expect(text()).toContain(notice);
});

it('accepts a waived report and counts a single answer once the whole survey qualifies', async () => {
  signIn('chapterless');
  server.surveyReportRpc.mockImplementation((name) => ({ error: null, data: name === 'get_staff_engagement_surveys' ? {
    surveys: [{ id: 'older', title: 'Older survey', floorWaived: true, status: 'closed', coverage: {}, reviewLane: { responseCount: 3 }, questions: [] }], nextCursor: null,
  } : {
    surveyId: 'older', available: true, privacyMinResponses: 3, responseCount: 3,
    questions: [{ id: 'q', label: 'Shift', type: 'checkbox', withheld: false, answered: 1, distribution: [{ value: 'Morning', count: 1 }] }],
  } }));
  await open('survey');
  await press(getExposed(screen!.container, 'Survey results'));
  await flush();
  await press(getExposed(screen!.container, 'View results for Older survey'));
  await flush();
  expect(text()).toContain('Morning · 1');
});

it('rejects an unwaived report whose stated effective floor is below 25', async () => {
  signIn('chapterless');
  server.surveyReportRpc.mockImplementation((name) => ({ error: null, data: name === 'get_staff_engagement_surveys' ? {
    surveys: [{ id: 'older', title: 'Older survey', status: 'closed', coverage: {}, reviewLane: { responseCount: 30 }, questions: [] }], nextCursor: null,
  } : {
    surveyId: 'older', available: true, privacyMinResponses: 24, responseCount: 30,
    questions: [{ id: 'invalid', label: 'Unreleased question', type: 'radio', withheld: false, answered: 30, distribution: [{ value: 'Unreleased answer', count: 30 }] }],
  } }));
  await open('survey');
  await press(getExposed(screen!.container, 'Survey results'));
  await flush();
  await press(getExposed(screen!.container, 'View results for Older survey'));
  await flush();
  expect(text()).toContain('Survey results could not be loaded.');
  expect(text()).not.toContain('Unreleased question');
  expect(text()).not.toContain('Unreleased answer');
});

it('pages past a bargaining-only page without reading bargaining results or switches', async () => {
  signIn('chapterless');
  const cursor = { id: 'bargaining', rank: 2, updatedAt: '2026-10-12T12:00:00Z' };
  server.surveyReportRpc.mockImplementation((name, args) => {
    if (name !== 'get_staff_engagement_surveys') throw new Error(`Unexpected RPC ${name}`);
    return { error: null, data: args.p_after ? {
      surveys: [{ id: 'ordinary', title: 'Earlier survey', status: 'closed', coverage: {}, reviewLane: { responseCount: 34 }, questions: [] }], nextCursor: null,
    } : {
      surveys: [{ id: 'bargaining', title: 'Bargaining survey', status: 'closed', coverage: {}, questions: [{ sectionKey: 'bargaining-v1:pay' }] }], nextCursor: cursor,
    } };
  });
  await open('survey');
  await press(getExposed(screen!.container, 'Survey results'));
  await flush();
  expect(text()).not.toContain('Bargaining survey');
  expect(text()).not.toContain('No survey results yet.');
  await press(getExposed(screen!.container, 'Load more'));
  await flush();
  expect(text()).toContain('34 submissions');
  expect(shows('View results for Earlier survey')).toBe(true);
  expect(server.surveyReportRpc).toHaveBeenCalledTimes(2);
  harnessApp().privacyCovered = true;
  await rerender();
  expect(text()).not.toContain('34 submissions');
});

it('loads older surveys with the server cursor and shows totals while the report is withheld', async () => {
  setPlatform('android');
  signIn('chapterless');
  const cursor = { id: 'recent', rank: 0, updatedAt: '2026-10-12T12:00:00Z' };
  let failPage = true;
  server.surveyReportRpc.mockImplementation((name, args) => {
    if (name === 'get_staff_engagement_surveys' && args.p_after && failPage) {
      failPage = false;
      return { data: null, error: { code: 'unavailable' } };
    }
    const data = name === 'get_staff_engagement_surveys' ? args.p_after
      ? { surveys: [{ id: 'older', title: 'Older survey', status: 'closed', coverage: {}, reviewLane: { responseCount: 2 }, questions: [] }], nextCursor: null }
      : { surveys: [{ id: 'recent', title: 'Recent survey', status: 'open', coverage: {}, reviewLane: { responseCount: 30 }, questions: [] }], nextCursor: cursor }
      : { surveyId: 'older', available: false, privacyMinResponses: 25, responseCount: 2, questions: [{ id: 'hidden', label: 'Hidden question' }] };
    return { data, error: null };
  });
  await open('survey');
  await press(getExposed(screen!.container, 'Survey results'));
  await flush();
  expect(text()).not.toContain('Older survey');
  await press(getExposed(screen!.container, 'Load more'));
  await flush();
  expect(text()).toContain('Survey history could not be loaded.');
  expect(text()).toContain('Recent survey');
  expect(text()).not.toContain('Older survey');
  await press(getExposed(screen!.container, 'Try again'));
  await flush();
  expect(text()).toContain('Recent survey');
  expect(text()).toContain('Older survey');
  expect(server.surveyReportRpc).toHaveBeenLastCalledWith('get_staff_engagement_surveys', { p_status: null, p_after: cursor, p_limit: 20 });
  await press(getExposed(screen!.container, 'View results for Older survey'));
  await flush();
  expect(text()).toContain('2 submissions');
  expect(text()).toContain('Results need at least 25 submissions.');
  expect(text()).not.toContain('Hidden question');
});

it.each<['en' | 'es', string, string]>([
  ['en', 'Submitted', 'Pulse counts organization surveys you still need to answer.'],
  ['es', 'Enviado', 'Pulso cuenta las encuestas de la organización que todavía tienes que responder.'],
])('distinguishes the survey list from the Pulse count in %s', async (language, submitted, note) => {
  harnessApp().memberLanguage = language;
  server.surveyAnswers = { q1: 'A submitted answer' };
  server.surveySubmitted = true;
  await open('survey');

  const { loadMobileMemberSurveys } = await import('../services/memberSurveys');
  const { surveysToAnswer, whatMattersSurveys } = await import('../lib/whatMattersShared');
  const snapshot = await loadMobileMemberSurveys();
  expect(surveysToAnswer(whatMattersSurveys(snapshot), new Date())).toHaveLength(0);
  expect(text()).toContain('Shift survey');
  expect(text()).toContain(submitted);
  expect(text()).toContain(note);
});

it.each<['en' | 'es', string, string]>([
  ['en', 'Find open surveys from your shop and organization', 'Shop surveys could not be refreshed.'],
  ['es', 'Encuentra las encuestas abiertas de tu campaña y organización', 'No se pudieron actualizar las encuestas de la campaña.'],
])('uses the campaign vocabulary for the survey intro and refresh error (%s)', async (language, intro, error) => {
  harnessApp().memberLanguage = language;
  server.chapterTerm = 'Shop';
  server.surveyTitle = 'Campaign shift survey';
  server.chapterSurveyReadFails = true;
  await open('survey');
  expect(text()).toContain(intro);
  expect(text()).toContain(error);
  expect(text()).toContain('Campaign shift survey');
  if (language === 'es') expect(text()).not.toMatch(/Shop/i);
});

it.each<['en' | 'es', string, string, string, string]>([
  ['en', 'QUARTERLY', 'Required', 'Quarterly worker survey', 'Complete this quarter’s survey to finish the worker check-in.'],
  ['es', 'TRIMESTRAL', 'Obligatorio', 'Encuesta trimestral de trabajadores', 'Completa esta encuesta para finalizar tu registro trimestral.'],
])('shows the required quarterly survey reminder in %s', async (language, badge, status, title, instruction) => {
  harnessApp().memberLanguage = language;
  server.quarterlyRequired = true;
  await open('survey');
  for (const copy of [badge, status, title, instruction]) expect(text()).toContain(copy);
  expect(text()).toContain('Shift survey');
  if (language === 'es') expect(text()).not.toMatch(/QUARTERLY|Required|Quarterly worker survey|Complete this quarter/);
});

// Record 14904 (as #14400 did for long lists): a long survey folds its
// questions behind one control that says how many there are, so the Voting
// screen stays readable by iPhone accessibility tools. A short survey is
// unchanged. Answers are kept while the questions are hidden.
it.each<['en' | 'es', string, string]>([
  ['en', 'Show the 12 questions', 'Hide the questions'],
  ['es', 'Mostrar las 12 preguntas', 'Ocultar las preguntas'],
])('folds a long survey behind a counted control and keeps its answers in %s', async (language, show, hide) => {
  harnessApp().memberLanguage = language;
  server.surveyLong = true;
  await open('survey');
  expect(text()).toContain('Shift survey');
  expect(text()).toContain(show);
  expect(text()).not.toContain('Long question 1');
  expect(shows('Answer 1A')).toBe(false);
  await press(getExposed(screen!.container, show));
  expect(text()).toContain('Long question 12');
  expect(text()).not.toContain(show);
  // Answering keeps the card open; hiding it is the person's own choice.
  await press(getExposed(screen!.container, 'Answer 3B'));
  expect(text()).toContain(hide);
  await press(getExposed(screen!.container, hide));
  expect(text()).not.toContain('Long question 3');
  await press(getExposed(screen!.container, show));
  const chosen = getExposed(screen!.container, 'Answer 3B');
  expect(chosen.getAttribute('aria-selected') ?? chosen.getAttribute('aria-checked')).toBe('true');
});

it('keeps a short survey open with no fold control', async () => {
  await open('survey');
  expect(text()).toContain('Your idea');
  expect(text()).not.toMatch(/Show the|Hide the questions/);
});

it('renders the survey selection limit in Spanish and keeps the authored options', async () => {
  harnessApp().memberLanguage = 'es';
  server.surveyCheckbox = true;
  await open('survey');
  expect(text()).toContain('Shift choices');
  expect(text()).toContain('Elige hasta 1.');
  await press(getExposed(screen!.container, 'Day'));
  expect(getExposed(screen!.container, 'Night').getAttribute('aria-disabled')).toBe('true');
});

it.each<Platform>(['ios', 'android'])('answers a campaign survey on %s and keeps the choice after a failed send', async (platform) => {
  setPlatform(platform);
  harnessApp().memberLanguage = 'es';
  server.chapterSurveyOpen = true;
  server.surveyAnswers = { q1: 'A submitted answer' };
  server.surveySubmitted = true;
  await open('survey');
  expect(text()).toContain('Tus encuestas');
  expect(text()).toContain('Encuesta de horarios');
  expect(text()).toContain('Shift survey');
  expect(text()).not.toContain('No hay encuestas abiertas');
  await press(getExposed(screen!.container, 'Por la mañana'));
  const submit = () => getExposed(screen!.container, 'Enviar respuesta');
  server.failNext = new Error('Transport stopped');
  await press(submit()); await flush();
  expect(text()).toContain('No se pudo enviar tu respuesta.');
  expect(server.chapterSurveyAnswer).toBeNull();
  await press(submit()); await flush();
  expect(server.chapterSurveyAnswer).toBe('morning');
  expect(text()).toContain('Tu respuesta se ha enviado.');
});

// Record 14723 (#14719): an organization survey gave
// its closing time in the fixed Eastern fallback. Both survey kinds now follow
// the reader's group clock, here a released Central zone, with its zone label.
it.each<['en' | 'es', string, string]>([
  ['en', 'Closes Dec 31, 2026, 11:00 PM CST', 'Closes Apr 14, 2099, 7:00 PM CDT'],
  ['es', 'Cierra el 31 dic 2026, 11:00 p. m. CST', 'Cierra el 14 abr 2099, 7:00 p. m. CDT'],
])('gives organization and campaign survey closing times in the reader\'s group clock in %s', async (language, organizationLine, chapterLine) => {
  harnessApp().memberLanguage = language;
  server.viewerZone = 'America/Chicago';
  server.surveyClosesAt = '2027-01-01T05:00:00Z';
  server.chapterSurveyOpen = true;
  await open('survey');
  expect(text()).toContain(organizationLine);
  expect(text()).toContain(chapterLine);
  expect(text()).not.toMatch(/\bES?T\b/u);
});

it.each<Platform>(['ios', 'android'])('shows an early-closed campaign survey as read-only on %s', async (platform) => {
  setPlatform(platform);
  harnessApp().memberLanguage = 'es';
  server.chapterSurveyOpen = true;
  server.chapterSurveyClosed = true;
  server.surveyAnswers = { q1: 'already answered' };
  server.surveySubmitted = true;
  await open('survey');
  expect(text()).toContain('Cerrado');
  expect(text()).toContain('Encuesta de horarios');
  expect(shows('Enviar respuesta')).toBe(false);
  expect(getExposed(screen!.container, 'Por la mañana').getAttribute('aria-disabled')).toBe('true');
  expect(server.chapterSurveyAnswer).toBeNull();
});

// #12813: on the Workload log the form opens from
// "Log this week", a kept draft opens it by itself, and a save does not fold
// its own confirmation away.
describe.each<Platform>(['ios', 'android'])('the folded workload entry on %s', (os) => {
  const LOG = 'Log this week';
  const KEPT = 'Draft kept. Your unsaved entry is below.';
  beforeEach(() => { setPlatform(os); folded = true; });

  it('opens on Log this week, reported folded, and shows the form after a press', async () => {
    await open('workload');
    const button = getExposed(screen!.container, LOG);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(text()).not.toContain('Workload for north');
    await press(button); await flush();
    expect(field('Issues').value).toBe('');
    expect(shows(LOG)).toBe(false);
    expect(text()).not.toContain(KEPT);
  });

  it('opens by itself on a kept draft and says the draft is kept', async () => {
    await open('workload');
    await press(getExposed(screen!.container, LOG)); await flush();
    await type(field('Issues'), '7');
    await resume();
    expect(shows(LOG)).toBe(false);
    expect(text()).toContain(KEPT);
    expect(field('Issues').value).toBe('7');
  });

  it('stays open after the kept draft is saved, so the confirmation shows', async () => {
    await open('workload');
    await press(getExposed(screen!.container, LOG)); await flush();
    await type(field('Issues'), '7');
    await resume();
    await press(getExposed(screen!.container, 'Save workload')); await flush();
    expect(server.workloadWrites).toHaveLength(1);
    expect(text()).toContain('Workload saved.');
    expect(shows(LOG)).toBe(false);
  });
});

// #13606: one fold for the unit and organization
// forms, kept open through the organization form's reload and retry.
describe.each<Platform>(['ios', 'android'])('the folded organization workload form on %s', (os) => {
  beforeEach(() => { setPlatform(os); signIn('chapter'); server.legacy = true; folded = true; });

  it('stays open through a failed read and its retry', async () => {
    server.refuseForm = true;
    await open('workload');
    await press(getExposed(screen!.container, 'Log this week')); await flush();
    expect(text()).toContain('The workload form could not be loaded.');
    server.refuseForm = false;
    await press(getExposed(screen!.container, 'Retry workload form')); await flush();
    expect(field('Issues').value).toBe('');
    expect(shows('Log this week')).toBe(false);
  });
});

it('pairs number fields two to a row, and gives each its own row with large text', async () => {
  const { workloadFieldRuns, WORKLOAD_PAIR_MAX_FONT_SCALE } = await import('./NativeUnitSettings');
  const fields = [{ key: 'a', type: 'number' }, { key: 'b', type: 'number' }, { key: 'c', type: 'number' }, { key: 'd', type: 'text' }, { key: 'e', type: 'number' }];
  const keys = (runs: { key: string }[][]) => runs.map((run) => run.map((field) => field.key).join(''));
  expect(keys(workloadFieldRuns(fields))).toEqual(['ab', 'c', 'd', 'e']);
  expect(keys(workloadFieldRuns(fields, WORKLOAD_PAIR_MAX_FONT_SCALE))).toEqual(['ab', 'c', 'd', 'e']);
  expect(keys(workloadFieldRuns(fields, 1.5))).toEqual(['a', 'b', 'c', 'd', 'e']);
});

describe.each<Platform>(['ios', 'android'])('workload entry for a unit through a session check on %s', (os) => {
  beforeEach(() => { setPlatform(os); });

  it('1. the same person returns to the exact typed entry', async () => {
    await open('workload');
    await type(field('Issues'), '7');
    await resume();
    expect(field('Issues').value).toBe('7');
  });

  it('2. nothing held shows while the reads are pending', async () => {
    await open('workload');
    await type(field('Issues'), '7');
    await leave();
    unconfirmReads(); await rerender();
    expect(text()).not.toContain('Workload for north');
    restore(); await rerender();
    expect(field('Issues').value).toBe('7');
  });

  it('3. another account starts blank', async () => {
    await open('workload');
    await type(field('Issues'), '7');
    await leave(); otherAccount(); await rerender();
    expect(field('Issues').value).toBe('');
  });

  it.each<Move>([['a left campaign', leaveChapter], ['a left organization', leaveOrganization]])('4. %s starts blank', async (_name, move) => {
    await open('workload');
    await type(field('Issues'), '7');
    await leave(); move(); await rerender();
    restore(); await rerender();
    expect(field('Issues').value).toBe('');
  });

  it('5. an authoritative refusal of the form read retires the entry', async () => {
    await open('workload');
    await type(field('Issues'), '7');
    server.refuseNextRead = true;
    await resume();
    expect(text()).toContain('Unit settings could not be loaded.');
    await press(getExposed(screen!.container, 'Retry unit settings')); await flush();
    expect(field('Issues').value).toBe('');
  });

  it("5b. the provider's own refusal retires the entry", async () => {
    await open('workload');
    await type(field('Issues'), '7');
    await leave(); refuseRead(); restore(); await rerender();
    expect(field('Issues').value).toBe('');
  });

  it.each<Move>([['sign-out', signOut], ['an MFA challenge', mfa]])('6. %s retires the entry', async (_name, move) => {
    await open('workload');
    await type(field('Issues'), '7');
    await leave(); move(); await rerender();
    restore(); await rerender();
    expect(field('Issues').value).toBe('');
  });

  it('7. a save in flight at the check that lands leaves the returning form blank, written once', async () => {
    await open('workload');
    await type(field('Issues'), '7');
    const held = gate(); server.writeGate = held.promise;
    await press(getExposed(screen!.container, 'Save workload'));
    await leave();
    held.open(); await flush();
    restore(); await rerender();
    expect(server.workloadWrites).toHaveLength(1);
    expect(server.workloadWrites[0]).toMatchObject({ unit: 'north', values: { cases: 7 } });
    expect(field('Issues').value).toBe('');
    expect(text()).not.toContain(UNCERTAIN);
  });

  it('8. a definite refusal of a save in flight returns the entry editable', async () => {
    await open('workload');
    await type(field('Issues'), '7');
    const held = gate(); server.writeGate = held.promise; server.failNext = postgrest(409, 'PT409', 'workload configuration changed; reload', 'workload_configuration_changed');
    await press(getExposed(screen!.container, 'Save workload'));
    await leave();
    held.open(); await flush();
    restore(); await rerender();
    expect(field('Issues').value).toBe('7');
    expect(field('Issues').disabled).toBe(false);
    expect(text()).toContain(RELOAD);
  });

  it('8b. keeps the entry editable when a demo visitor\'s save was practice (#16388)', async () => {
    await open('workload');
    await type(field('Issues'), '7');
    server.failNext = attachBusinessRpcProvenance({ code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' }, 403);
    await press(getExposed(screen!.container, 'Save workload'));
    await flush();
    expect(field('Issues').value).toBe('7');
    expect(field('Issues').disabled).toBe(false);
    expect(text()).toContain('Practice only. The demo did not keep this.');
  });

  it('9. a lost answer is locked, offers Discard, and is sent again only on a deliberate tap', async () => {
    await open('workload');
    await type(field('Issues'), '7');
    const held = gate(); server.writeGate = held.promise; server.failNext = new TypeError('Network request failed');
    await press(getExposed(screen!.container, 'Save workload'));
    await leave();
    held.open(); await flush();
    server.writeGate = null;
    restore(); await rerender();
    expect(text()).toContain(UNCERTAIN);
    expect(field('Issues').value).toBe('7');
    expect(field('Issues').disabled).toBe(true);
    expect(server.workloadWrites).toHaveLength(1);
    await press(getExposed(screen!.container, 'Save workload again')); await flush();
    expect(server.workloadWrites).toHaveLength(2);
    expect(field('Issues').value).toBe('');
  });

  // Record 16114: an entry whose answer was lost is looked for in the person's
  // own log, newer than the newest one before it, before it is sent again.
  describe.each<'en' | 'es'>(['en', 'es'])('an entry whose answer was lost (%s)', (language) => {
    const t = nativeUiText(language);
    const lose = async () => {
      harnessApp().memberLanguage = language;
      server.newestLog.mockResolvedValue('2026-12-17T15:00:00+00:00');
      savedAgain.mockClear();
      await open('workload');
      await type(field('Issues'), '7');
      server.failNext = new TypeError('Network request failed');
      await press(getExposed(screen!.container, t('Save workload'))); await flush();
    };

    it('is found, named by its day and never saved twice', async () => {
      server.findEntry.mockResolvedValueOnce({ day: '2026-12-24' });
      await lose();
      expect(server.findEntry).toHaveBeenCalledWith({ values: { cases: 7 }, status: 'logged' }, '2026-12-17T15:00:00+00:00');
      expect(server.newestLog).toHaveBeenCalledOnce();
      expect(server.workloadWrites).toHaveLength(1);
      expect(text()).toContain(language === 'es' ? 'Tu registro de carga de trabajo del 24 dic 2026 se guardó.' : 'Your workload entry for Dec 24, 2026 was saved.');
      expect(shows(t('Save workload again'))).toBe(false);
      expect(field('Issues').value).toBe('');
      expect(field('Issues').disabled).toBe(false);
      expect(savedAgain).toHaveBeenCalledOnce();
    });

    it('is not saved again while the log cannot be read, and is found when it arrived late', async () => {
      server.findEntry.mockRejectedValue(new Error('offline'));
      await lose();
      const unread = language === 'es' ? 'no se pudo leer tu registro de carga de trabajo.' : 'your workload log could not be read.';
      expect(text()).toContain(unread);
      await press(getExposed(screen!.container, t('Save workload again'))); await flush();
      expect(server.workloadWrites).toHaveLength(1);
      expect(text()).toContain(unread);
      expect(field('Issues').value).toBe('7');
      server.findEntry.mockReset().mockResolvedValue(null);
      server.failNext = new TypeError('Network request failed');
      await press(getExposed(screen!.container, t('Save workload again'))); await flush();
      expect(server.workloadWrites).toHaveLength(2);
      expect(text()).toContain(language === 'es' ? 'Volvimos a leer tu registro de carga de trabajo y no está.' : 'We read your workload log again and it is not there.');
      server.findEntry.mockResolvedValue({ day: '2026-12-24' });
      await press(getExposed(screen!.container, t('Save workload again'))); await flush();
      expect(server.workloadWrites).toHaveLength(2);
      expect(shows(t('Save workload again'))).toBe(false);
    });
  });

  it('asks for the newest entry before a first save, and sends nothing when that does not answer', async () => {
    await open('workload');
    await type(field('Issues'), '7');
    server.newestLog.mockRejectedValueOnce(new Error('offline'));
    await press(getExposed(screen!.container, 'Save workload')); await flush();
    expect(server.workloadWrites).toHaveLength(0);
    expect(text()).toContain('Your entry was not saved. Check your connection and save it again.');
    expect(field('Issues').value).toBe('7');
    expect(field('Issues').disabled).toBe(false);
    server.newestLog.mockResolvedValueOnce('2026-12-20T15:00:00+00:00');
    server.failNext = new TypeError('Network request failed');
    await press(getExposed(screen!.container, 'Save workload')); await flush();
    expect(server.findEntry).toHaveBeenCalledWith({ values: { cases: 7 }, status: 'logged' }, '2026-12-20T15:00:00+00:00');
  });

  // Another chapter with the same roles retires the entry while the newest one
  // is read; the organization's form stays. Nothing empty is sent in its place.
  it('sends nothing when the entry was retired while the newest one was read', async () => {
    server.legacy = true;
    await open('workload');
    await type(field('Issues'), '7');
    let answer!: (time: string | null) => void;
    server.newestLog.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await press(getExposed(screen!.container, 'Save workload')); await flush();
    leaveChapter();
    Object.assign(harnessApp(), { chapterMemberships: [{ chapterID: 'chapter-b', organizationID: 'org-a', selected: true, chapterRoles: ['admin'], organizationRoles: [] }] });
    await rerender();
    await act(async () => { answer(null); }); await flush();
    expect(server.workloadWrites).toHaveLength(0);
  });

  // Record 15068: the save waits for its answer with no read deadline, as on
  // the website. One slower than the deadline is written once, says so, and is
  // never locked as unconfirmed.
  it('9b. a save slower than the read deadline is written once and never locked as unconfirmed', async () => {
    const { READ_DEADLINE_MS } = await import('../lib/readDeadline');
    await open('workload');
    await type(field('Issues'), '7');
    const held = gate(); server.writeGate = held.promise;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await press(getExposed(screen!.container, 'Save workload'));
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1_000); });
      expect(text()).not.toContain(UNCERTAIN);
      server.writeGate = null; held.open(); await flush();
    } finally {
      vi.useRealTimers();
    }
    await flush();
    expect(server.workloadWrites).toHaveLength(1);
    expect(text()).toContain('Workload saved.');
    expect(text()).not.toContain(UNCERTAIN);
    expect(field('Issues').value).toBe('');
  });

  // #9436: only the session writer's refusal before
  // sending, or a PostgREST-shaped 4xx answer with a code this save can
  // produce, proves no entry was inserted. A 5xx or missing status, a body
  // without PostgREST's shape, or any other code may follow a committed insert,
  // so the entry stays locked.
  it.each<[string, unknown]>([
    ['a gateway 502 carrying 42501', postgrest(502, '42501', 'Bad Gateway')],
    ['a gateway 503 carrying 42501', postgrest(503, '42501', 'Service Unavailable')],
    ['a gateway 504 carrying 42501', postgrest(504, '42501', 'Gateway Timeout')],
    ['a 403 carrying 42501 in a body without PostgREST\'s shape', answered(403, { code: '42501', message: 'Forbidden' })],
    ['42501 with no status recorded', { code: '42501', message: 'authentication required', details: null, hint: null }],
    ['a gateway-shaped five-character code', answered(504, { code: 'E5040', message: 'Gateway Timeout', details: 'upstream timed out after the request was sent' })],
    ['a well-formed SQLSTATE this save never raises', postgrest(400, 'P0001', 'raise_exception')],
    ['a gateway word as its code', answered(504, { code: 'upstream_timeout', message: 'The upstream server is timing out' })],
    ['a short numeric code', answered(504, { code: '504', message: 'Gateway Timeout' })],
    ['a gateway status and no code', answered(504, { message: 'Gateway Timeout' })],
    ['a 4xx status and no code', answered(429, { message: 'Too Many Requests' })],
    ['a transport failure', answered(0, { code: '', message: 'TypeError: Network request failed', details: '', hint: '' })],
    // The writer's marker in an answer proves nothing.
    ['a PostgREST-shaped 4xx body whose details name the writer refusal', postgrest(400, 'P0001', 'The account changed before this was sent.', 'writer_session_changed')],
    ['a gateway 403 body whose details name the writer refusal', answered(403, { message: 'Forbidden', details: 'writer_session_changed' })],
    ['an error carrying the writer marker that the writer did not make', Object.assign(new Error('The account changed before this was sent.'), { details: 'writer_session_changed' })],
    ['a writer refusal object that came back through an answer', attachBusinessRpcProvenance(new WriterSessionChanged(), 403)],
  ])('9b. a rejected save whose error carries %s stays locked with Save again and Discard', async (_name, error) => {
    await open('workload');
    await type(field('Issues'), '7');
    server.failNext = error;
    await press(getExposed(screen!.container, 'Save workload')); await flush();
    await resume();
    expect(text()).toContain(UNCERTAIN);
    expect(field('Issues').value).toBe('7');
    expect(field('Issues').disabled).toBe(true);
    expect(shows('Save workload again')).toBe(true);
    expect(shows('Discard this entry')).toBe(true);
    expect(server.workloadWrites).toHaveLength(1);
  });

  it.each<[string, unknown]>([
    ['the access refusal', postgrest(403, '42501', 'authentication required')],
    ['a changed form', postgrest(409, 'PT409', 'workload configuration changed; reload', 'workload_configuration_changed')],
    ['a refused value', postgrest(400, '22023', 'invalid workload value')],
    ['a check SQLSTATE', postgrest(400, '23514', 'violates check constraint')],
    ['a PostgREST code', postgrest(401, 'PGRST301', 'JWT expired')],
    ['the writer refusal before sending', new WriterSessionChanged()],
  ])('9c. a save refused with %s returns the entry editable', async (_name, error) => {
    await open('workload');
    await type(field('Issues'), '7');
    server.failNext = error;
    await press(getExposed(screen!.container, 'Save workload')); await flush();
    await resume();
    expect(text()).not.toContain(UNCERTAIN);
    expect(field('Issues').value).toBe('7');
    expect(field('Issues').disabled).toBe(false);
    expect(text()).toContain(RELOAD);
  });

  it('10. Discard clears an unconfirmed entry', async () => {
    await open('workload');
    await type(field('Issues'), '7');
    server.failNext = new TypeError('Network request failed');
    await press(getExposed(screen!.container, 'Save workload')); await flush();
    await resume();
    await press(getExposed(screen!.container, 'Discard this entry'));
    expect(field('Issues').value).toBe('');
    expect(server.workloadWrites).toHaveLength(1);
  });

  it('11. a form that changed meanwhile keeps the entry, says so, and saves nothing onto it', async () => {
    await open('workload');
    await type(field('Issues'), '7');
    server.settingsRevision = 'revision-2';
    await resume();
    expect(field('Issues').value).toBe('7');
    expect(text()).toContain(FORM_STALE);
    await press(getExposed(screen!.container, 'Save workload')); await flush();
    expect(server.workloadWrites).toHaveLength(0);
    expect(text()).toContain(RELOAD);
    await press(getExposed(screen!.container, 'Discard this entry'));
    expect(field('Issues').value).toBe('');
    expect(text()).not.toContain(FORM_STALE);
  });

  it('12. with several units it returns to the unit the entry was typed for', async () => {
    server.units = [{ id: 'north', name: 'North' }, { id: 'south', name: 'South' }];
    await open('workload');
    await press(getExposed(screen!.container, 'South')); await flush();
    await type(field('Issues'), '4');
    await resume();
    expect(text()).toContain('Workload for south');
    expect(field('Issues').value).toBe('4');
  });
});

describe.each<Platform>(['ios', 'android'])('organization workload form through a session check on %s', (os) => {
  describe.each<StaffKind>(['chapter', 'chapterless'])('for a %s officer', (staff) => {
    beforeEach(() => { setPlatform(os); signIn(staff); server.legacy = true; });

    it('1. the same person returns to the exact typed entry', async () => {
      await open('workload');
      await type(field('Issues'), '3');
      await resume();
      expect(field('Issues').value).toBe('3');
    });

    it('3. another account starts blank', async () => {
      await open('workload');
      await type(field('Issues'), '3');
      await leave(); otherAccount(); await rerender();
      expect(field('Issues').value).toBe('');
    });

    it('5. an authoritative refusal of the form read retires the entry', async () => {
      await open('workload');
      await type(field('Issues'), '3');
      server.refuseForm = true;
      await resume();
      expect(text()).toContain('The workload form could not be loaded.');
      await press(getExposed(screen!.container, 'Retry workload form')); await flush();
      expect(field('Issues').value).toBe('');
    });

    it('7. a save in flight at the check that lands leaves the returning form blank, written once', async () => {
      await open('workload');
      await type(field('Issues'), '3');
      const held = gate(); server.writeGate = held.promise;
      await press(getExposed(screen!.container, 'Save workload'));
      await leave();
      held.open(); await flush();
      restore(); await rerender();
      expect(server.workloadWrites).toHaveLength(1);
      expect(server.workloadWrites[0]).toMatchObject({ unit: null, values: { cases: 3 } });
      expect(field('Issues').value).toBe('');
    });
  });
});

describe.each<Platform>(['ios', 'android'])('unit configuration editor through a session check on %s', (os) => {
  beforeEach(() => { setPlatform(os); server.units = [{ id: 'north', name: 'North' }, { id: 'south', name: 'South' }]; });
  const categoryName = () => field(/category name$/);

  it('shows the unit editor title and save action in Spanish', async () => {
    harnessApp().memberLanguage = 'es';
    await open('editor');
    expect(text()).toContain('Configuración de la unidad');
    expect(exposedNames(screen!.container)).toContain('Guardar la configuración de la unidad');
  });

  it('1. the same person returns to the exact typed change', async () => {
    await open('editor');
    await type(categoryName(), 'Concerns');
    await resume();
    expect(categoryName().value).toBe('Concerns');
  });

  it('2. nothing held shows while the reads are pending', async () => {
    await open('editor');
    await type(categoryName(), 'Concerns');
    await leave();
    unconfirmReads(); await rerender();
    expect(text()).not.toContain('Issues');
    restore(); await rerender();
    expect(categoryName().value).toBe('Concerns');
  });

  it('3. another account starts from the server settings', async () => {
    await open('editor');
    await type(categoryName(), 'Concerns');
    await leave(); otherAccount(); await rerender();
    expect(categoryName().value).toBe('Issues');
  });

  it.each<Move>([['a left campaign', leaveChapter], ['a left organization', leaveOrganization]])('4. %s starts from the server settings', async (_name, move) => {
    await open('editor');
    await type(categoryName(), 'Concerns');
    await leave(); move(); await rerender();
    restore(); await rerender();
    expect(categoryName().value).toBe('Issues');
  });

  it("5. an authoritative refusal of the editor's read retires the change", async () => {
    await open('editor');
    await type(categoryName(), 'Concerns');
    server.refuseNextRead = true;
    await resume();
    expect(text()).not.toContain('Issues');
    await leave(); restore(); await rerender();
    expect(categoryName().value).toBe('Issues');
  });

  it.each<Move>([['sign-out', signOut], ['an MFA challenge', mfa]])('6. %s retires the change', async (_name, move) => {
    await open('editor');
    await type(categoryName(), 'Concerns');
    await leave(); move(); await rerender();
    restore(); await rerender();
    expect(categoryName().value).toBe('Issues');
  });

  it('7. a save in flight at the check that lands is written once and the return shows the saved settings', async () => {
    await open('editor');
    await type(categoryName(), 'Concerns');
    const held = gate(); server.writeGate = held.promise;
    await press(getExposed(screen!.container, 'Save unit settings'));
    await leave();
    held.open(); await flush();
    restore(); await rerender();
    expect(server.settingsWrites).toHaveLength(1);
    expect(server.chapterVersion).toBe(2);
    expect(categoryName().value).toBe('Concerns');
    expect(text()).not.toContain(SETTINGS_STALE);
    expect(text()).not.toContain(SETTINGS_UNCONFIRMED);
    expect(text()).not.toContain(RELOAD);
  });

  // Record 15068: a settings save slower than the read deadline is written
  // once and shows as saved, never as unconfirmed before it lands.
  it('7b. a save slower than the read deadline is written once and shows as saved', async () => {
    const { READ_DEADLINE_MS } = await import('../lib/readDeadline');
    await open('editor');
    await type(categoryName(), 'Concerns');
    const held = gate(); server.writeGate = held.promise;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await press(getExposed(screen!.container, 'Save unit settings'));
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1_000); });
      expect(text()).not.toContain(SETTINGS_UNCONFIRMED);
      server.writeGate = null; held.open(); await flush();
    } finally {
      vi.useRealTimers();
    }
    await flush();
    expect(server.settingsWrites).toHaveLength(1);
    expect(server.chapterVersion).toBe(2);
    expect(text()).toContain('Settings saved.');
    expect(text()).not.toContain(SETTINGS_UNCONFIRMED);
    expect(text()).not.toContain(RELOAD);
  });

  it('8. losing the reply to a save in flight returns the change editable', async () => {
    await open('editor');
    await type(categoryName(), 'Concerns');
    const held = gate(); server.writeGate = held.promise; server.failNext = new TypeError('Network request failed');
    await press(getExposed(screen!.container, 'Save unit settings'));
    await leave();
    held.open(); await flush();
    restore(); await rerender();
    expect(categoryName().value).toBe('Concerns');
    expect(categoryName().disabled).toBe(false);
    expect(text()).toContain(SETTINGS_UNCONFIRMED);
    expect(server.settingsWrites).toHaveLength(1);
  });

  it('9. settings that changed meanwhile keep the change, say so, and the save is refused, never written over', async () => {
    await open('editor');
    await type(categoryName(), 'Concerns');
    server.chapterVersion = 5; server.chapterOverrides = { forms: [] };
    await resume();
    expect(categoryName().value).toBe('Concerns');
    expect(text()).toContain(SETTINGS_STALE);
    await press(getExposed(screen!.container, 'Save unit settings')); await flush();
    expect(server.settingsWrites).toEqual([expect.objectContaining({ expected: 1 })]);
    expect(server.chapterVersion).toBe(5);
    expect(server.chapterOverrides).toEqual({ forms: [] });
    expect(text()).toContain(RELOAD);
    await press(getExposed(screen!.container, 'Discard my changes'));
    expect(categoryName().value).toBe('Issues');
  });

  it('10. it returns to the unit last chosen, with that unit\'s change', async () => {
    await open('editor');
    await press(getExposed(screen!.container, 'South')); await flush();
    await press(getExposed(screen!.container, 'Use campaign settings for Forms: On')); await flush();
    expect(shows('Use campaign settings for Forms: Off')).toBe(true);
    await resume();
    expect(shows('Use campaign settings for Forms: Off')).toBe(true);
    await press(getExposed(screen!.container, 'Save unit settings')); await flush();
    expect(server.settingsWrites).toEqual([expect.objectContaining({ unit: 'south', expected: 1, values: { forms: ['grievance'] } })]);
  });
});

describe.each<Platform>(['ios', 'android'])('survey answers through a session check on %s', (os) => {
  describe.each<StaffKind>(['chapter', 'chapterless'])('for a %s officer', (staff) => {
    beforeEach(() => { setPlatform(os); signIn(staff); });
    const answer = () => field('Your idea');

    it('1. the same person returns to the exact unsaved answer', async () => {
      await open('survey');
      await type(answer(), 'Fair rotas');
      await resume();
      expect(answer().value).toBe('Fair rotas');
    });

    it('2. nothing held shows while the reads are pending', async () => {
      await open('survey');
      await type(answer(), 'Fair rotas');
      await leave();
      unconfirmReads(); await rerender();
      expect(text()).not.toContain('Fair rotas');
      expect(shows('Your idea')).toBe(false);
      restore(); await rerender();
      expect(answer().value).toBe('Fair rotas');
    });

    it('3. another account starts from its own saved answers', async () => {
      await open('survey');
      await type(answer(), 'Fair rotas');
      await leave(); otherAccount(); await rerender();
      expect(answer().value).toBe('');
    });

    it.each<Move>([['a left campaign', leaveChapter], ['a left organization', leaveOrganization]])('4. %s starts blank', async (_name, move) => {
      await open('survey');
      await type(answer(), 'Fair rotas');
      await leave(); move(); await rerender();
      restore(); await rerender();
      expect(answer().value).toBe('');
    });

    it("5. the provider's refusal retires the answers", async () => {
      await open('survey');
      await type(answer(), 'Fair rotas');
      await leave(); refuseRead(); restore(); await rerender();
      expect(answer().value).toBe('');
    });

    it.each<Move>([['sign-out', signOut], ['an MFA challenge', mfa]])('6. %s retires the answers', async (_name, move) => {
      await open('survey');
      await type(answer(), 'Fair rotas');
      await leave(); move(); await rerender();
      restore(); await rerender();
      expect(answer().value).toBe('');
    });

    it('7. a save in flight at the check that lands is written once and the return shows it saved', async () => {
      await open('survey');
      await type(answer(), 'Fair rotas');
      const held = gate(); server.writeGate = held.promise;
      await press(getExposed(screen!.container, 'Save for later'));
      await leave();
      held.open(); await flush();
      restore(); await rerender();
      expect(server.surveyWrites).toEqual([{ kind: 'save', surveyID: 'survey-1', answers: { q1: 'Fair rotas' } }]);
      expect(answer().value).toBe('Fair rotas');
      expect(text()).not.toContain(SURVEY_STALE);
    });

    it('8. a definite failure of a save in flight returns the answers editable with the failure', async () => {
      await open('survey');
      await type(answer(), 'Fair rotas');
      const held = gate(); server.writeGate = held.promise; server.failNext = { code: 'P0001', message: 'refused' };
      await press(getExposed(screen!.container, 'Save for later'));
      await leave();
      held.open(); await flush();
      restore(); await rerender();
      expect(answer().value).toBe('Fair rotas');
      expect(answer().disabled).toBe(false);
      expect(text()).toContain('Survey progress could not be saved.');
      expect(server.surveyWrites).toHaveLength(1);
    });

    it('9. a submit in flight at the check that lands closes the survey, submitted once', async () => {
      await open('survey');
      await type(answer(), 'Fair rotas');
      const held = gate(); server.writeGate = held.promise;
      await press(getExposed(screen!.container, 'Submit survey'));
      await leave();
      held.open(); await flush();
      restore(); await rerender();
      expect(server.surveyWrites).toEqual([{ kind: 'submit', surveyID: 'survey-1', answers: { q1: 'Fair rotas' } }]);
      expect(text()).toContain('Your response is complete.');
    });

    it('10. saved answers that changed meanwhile keep the unsaved ones, say so, and can be let go', async () => {
      server.surveyAnswers = { q1: 'Old idea' };
      await open('survey');
      await type(answer(), 'Fair rotas');
      server.surveyAnswers = { q1: 'Web idea' };
      await resume();
      expect(answer().value).toBe('Fair rotas');
      expect(text()).toContain(SURVEY_STALE);
      await press(getExposed(screen!.container, 'Use my saved answers'));
      expect(answer().value).toBe('Web idea');
    });

    it('11. a response submitted elsewhere keeps the unsaved answers, locked, until the person discards them', async () => {
      await open('survey');
      await type(answer(), 'Fair rotas');
      server.surveyAnswers = { q1: 'Web idea' }; server.surveySubmitted = true;
      await resume();
      // Kept, locked, with a notice; nothing offered to send them again.
      expect(text()).toContain(SUBMITTED_ELSEWHERE);
      expect(answer().value).toBe('Fair rotas');
      expect(answer().disabled).toBe(true);
      expect(shows('Save for later')).toBe(false);
      expect(shows('Submit survey')).toBe(false);
      // Still kept after another session check.
      await resume();
      expect(answer().value).toBe('Fair rotas');
      expect(server.surveyWrites).toEqual([]);
      // Only the person's Discard releases them.
      await press(getExposed(screen!.container, 'Discard my unsaved answers'));
      expect(text()).toContain('Your response is complete.');
      expect(shows('Your idea')).toBe(false);
      await resume();
      expect(text()).toContain('Your response is complete.');
      expect(text()).not.toContain(SUBMITTED_ELSEWHERE);
      expect(server.surveyWrites).toEqual([]);
    });

    it('11b. its own confirmed submit releases the answers with no notice', async () => {
      await open('survey');
      await type(answer(), 'Fair rotas');
      await press(getExposed(screen!.container, 'Submit survey')); await flush();
      await resume();
      expect(text()).toContain('Your response is complete.');
      expect(text()).not.toContain(SUBMITTED_ELSEWHERE);
      expect(server.surveyWrites).toHaveLength(1);
    });
  });
});

// #15068: a survey save or submit waits for its answer with no read deadline,
// as on the website. One slower than the deadline is written once and shown as
// done, never as a failure first.
describe.each<Platform>(['ios', 'android'])('a slow survey write on %s', (os) => {
  beforeEach(() => { setPlatform(os); server.deadlineMs = 5; });
  const pastDeadline = async () => { await act(async () => { await new Promise((done) => { setTimeout(done, 40); }); }); await flush(); };

  it.each<[string, string, string]>([
    ['Save for later', 'Progress saved.', 'Survey progress could not be saved.'],
    ['Submit survey', 'Your response is complete.', 'Survey could not be submitted.'],
  ])('%s shows the slow write as done, written once', async (label, done, failed) => {
    await open('survey');
    await type(field('Your idea'), 'Fair rotas');
    const held = gate(); server.writeGate = held.promise;
    await press(getExposed(screen!.container, label));
    await pastDeadline();
    expect(text()).not.toContain(failed);
    server.writeGate = null; held.open(); await flush();
    expect(text()).toContain(done);
    expect(text()).not.toContain(failed);
    expect(server.surveyWrites).toHaveLength(1);
  });

  it('sends a slow campaign survey answer once and says it was sent', async () => {
    harnessApp().memberLanguage = 'es';
    server.chapterSurveyOpen = true;
    server.surveyAnswers = { q1: 'A submitted answer' };
    server.surveySubmitted = true;
    await open('survey');
    await press(getExposed(screen!.container, 'Por la mañana'));
    const held = gate(); server.writeGate = held.promise;
    await press(getExposed(screen!.container, 'Enviar respuesta'));
    await pastDeadline();
    expect(text()).not.toContain('No se pudo enviar tu respuesta.');
    server.writeGate = null; held.open(); await flush();
    expect(server.chapterSurveyAnswer).toBe('morning');
    expect(text()).toContain('Tu respuesta se ha enviado.');
    expect(text()).not.toContain('No se pudo enviar tu respuesta.');
  });
});

// After one failed refresh nothing reads again by itself, so a loading line
// here stood for good. Each form says why and offers Try again.
describe.each<Platform>(['ios', 'android'])('a form whose saved work could not be checked on %s', (os) => {
  beforeEach(() => { setPlatform(os); });

  it.each<[string, View, boolean, string]>([
    ['the workload entry of a unit', 'workload', false, 'Loading your entry…'],
    ['the workload entry of an organization', 'workload', true, 'Loading your entry…'],
    ['the unit settings', 'editor', false, 'Loading unit settings…'],
    ['a survey', 'survey', false, 'Loading your answers…'],
  ])('%s says why it stays closed, tries again and opens', async (_name, page, legacy, loading) => {
    server.legacy = legacy;
    const refresh = vi.fn(async () => undefined);
    await open(page);
    await leave();
    unconfirmReads(); await rerender();
    Object.assign(harnessApp(), { refresh });
    await act(async () => { noteResumeDraftReadFailure({ status: 0 }); }); await rerender();
    expect(text()).toContain('Your saved work could not be checked. Check your connection and try again.');
    expect(text()).not.toContain(loading);
    await press(getExposed(screen!.container, 'Try again')); await flush();
    expect(refresh).toHaveBeenCalledExactlyOnceWith('user-refresh');
    restore(); await rerender();
    expect(text()).not.toContain('could not be checked');
    expect(text()).not.toContain(loading);

    // A refused read is over too: no loading line, and its own words.
    unconfirmReads(); await rerender();
    await act(async () => { noteResumeDraftReadFailure({ status: 403, code: '42501' }); }); await rerender();
    expect(text()).toContain('These items could not be loaded. Retry to check your current access.');
    expect(text()).not.toContain(loading);
  });

  it('several surveys say it once, above them', async () => {
    server.chapterSurveyOpen = true;
    await open('survey');
    unconfirmReads(); await rerender();
    expect(text().split('Loading your answers…')).toHaveLength(3);
    await act(async () => { noteResumeDraftReadFailure({ status: 0 }); }); await rerender();
    expect(text().split('Your saved work could not be checked.')).toHaveLength(2);
    expect(exposedNames(screen!.container).filter((name) => name === 'Try again')).toHaveLength(1);
  });
});

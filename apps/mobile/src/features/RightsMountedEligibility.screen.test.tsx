// @vitest-environment jsdom
import { act, createContext, createElement as h, useContext, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HatKey } from '../lib/hatFunctions';
import { stubPlainRequire } from '../testing/plainRequire';
import { harnessApp } from '../testing/retainedDraftHarness';
import { exposedNames, press, render, setPlatform, type as typeInto, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { nativeUiText } from '../lib/nativeUiCopy';
import type { LivedInRights } from '../services/livedIn';
import type { AppMode } from '../state/AppProvider';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';

// #13794: where no steward could receive a request (none named, none who can
// read the member, or the member is the only steward), the rights guide shows
// the website's fallback in the button's place, in English and Spanish; where
// a steward can receive it, the button sends the request as before.
const VisitContext = createContext<ReturnType<typeof useSharedDemoVisit>>(null);
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', sampleHat: null as HatKey | null, userID: 'member-a', country: 'US' as string | null, chapter: 'chapter-a' }));
const device = vi.hoisted(() => new Map<string, string>());
const load = vi.hoisted(() => ({ rights: vi.fn(), request: vi.fn(), progress: vi.fn(), announce: vi.fn() }));
const nav = vi.hoisted(() => ({ canGoBack: true, back: vi.fn(), replace: vi.fn(), setOptions: vi.fn() }));

vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
// #13175: the staff survey results reached through LiveLivedInScreens draw a Pareto chart with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => device.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { device.set(key, value); },
  deleteItemAsync: async (key: string) => { device.delete(key); },
}));
vi.mock('../lib/config', () => ({ mobileConfig: { supabaseUrl: 'https://rights.example.invalid' } }));
vi.mock('expo-router', () => ({
  useIsFocused: () => true,
  useNavigation: () => nav,
  useRouter: () => ({ canGoBack: () => nav.canGoBack, back: nav.back, replace: nav.replace }),
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', memberLanguage: app.language, session: { user: { id: app.userID }, access_token: 'fixture-a' }, organizationID: 'org-a',
  chapterMemberships: [{ chapterID: app.chapter, organizationID: 'org-a', selected: true }],
  sessionRestricted: false, captureAuthenticatedSessionGuard: () => () => true, authorizedRoles: ['member'],
  dashboard: { member: { chapterID: app.chapter } }, sampleHat: app.sampleHat, liveSampleBackend: app.sampleHat !== null,
  regionalFormats: app.country ? { country: app.country, dateOrder: 'MDY', clock: 'h12' } : null,
  sharedDemoVisit: useContext(VisitContext),
}) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../components/TopChrome', () => ({
  FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children),
  withAlpha: (hex: string) => hex,
}));
vi.mock('./TaskDocumentHandoffProvider', () => ({ useTaskDocumentHandoff: () => ({ active: false, pending: null }) }));
vi.mock('./WorkFilterPresetsCard', () => ({ WorkFilterButton: () => null, WorkFilterPresetsCard: () => null }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null, NativeCoachMark: () => null, NativeOrgStartGuide: () => null }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../components/AskCompassButton', () => ({ AskCompassButton: () => null }));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: () => null }));
vi.mock('../components/QuarterlySurveyGate', () => ({ QuarterlySurveyGate: () => null }));
vi.mock('./ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({ onScrollProgress: undefined }) }));
vi.mock('./learning/LearningContentManager', () => ({ LearningContentManager: () => null }));
vi.mock('./learning/LearningLibrarySection', () => ({ LearningLibrarySection: () => null }));
vi.mock('./CaseRowTopicCards', () => ({ ChapterCaseRowTopicCard: () => null }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => null }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => load.announce }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), select: vi.fn(), warning: vi.fn() } }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => fakeClient, session?.user?.id ?? 'member-a'), getSupabaseClient: () => fakeClient, assertFreshMobileCalendarSession: vi.fn(), loadMobileMemberReportCard: vi.fn() }));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(), isCalendarExportAvailable: () => false }));
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
type LivedInService = typeof import('../services/livedIn');
vi.mock('../services/livedIn', async (original) => {
  const actual = await original<LivedInService>();
  return { ...actual, loadMobileRightsHistory: load.rights, saveMobileRightsProgress: load.progress };
});

import { LiveLivedInScreen } from './LiveLivedInScreens';

const lesson = (requestStatus: string | null = null): LivedInRights['lessons'][number] => ({
  id: 'surprise-meeting', label: 'Weingarten', title: 'Surprise disciplinary meeting', description: 'Ask for a committee member before an investigatory meeting.',
  steps: ['Ask for a committee member', 'Stay calm'], script: 'I request my committee member.', completedSteps: [0], requestStatus,
});
const rights = (stewardPresence?: LivedInRights['stewardPresence'], requestStatus: string | null = null): LivedInRights => ({ lessons: [lesson(requestStatus)], articles: [], stewardPresence });

const SIGNED_IN = harnessApp().mode as AppMode;
function VisitHost({ children }: { children: ReactNode }) {
  const visit = useSharedDemoVisit(SIGNED_IN, app.userID, app.sampleHat);
  return h(VisitContext.Provider, { value: visit }, children);
}
const tree = () => h(VisitHost, null, h(LiveLivedInScreen, { featureKey: 'rights', sourceID: 'rights:guide-one' }));

afterAll(stubPlainRequire({ '../lib/config': { mobileConfig: { supabaseUrl: '' } } }));
let screen: Rendered | null = null;
beforeEach(() => {
  app.language = 'en'; app.sampleHat = null; app.userID = 'member-a'; app.country = 'US'; app.chapter = 'chapter-a';
  backend.grants = { 'chapter-a': true, 'chapter-b': true }; backend.refuse = false; backend.hold = null; backend.calls.length = 0; backend.records = {};
  device.clear();
  load.rights.mockReset(); load.request.mockReset(); load.progress.mockReset(); load.announce.mockReset();
  load.rights.mockImplementation(async () => snapshot(app.chapter));
  nav.canGoBack = true; nav.back.mockClear(); nav.replace.mockClear(); nav.setOptions.mockClear();
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });
const names = () => exposedNames(screen!.container).map((name) => name.startsWith('Read lesson:') ? 'Read lesson' : name.startsWith('Leer lección:') ? 'Leer lección' : name);
const named = (name: string) => [...screen!.container.querySelectorAll('[aria-label]')].find((node) => node.getAttribute('aria-label') === name || (['Read lesson', 'Leer lección'].includes(name) && node.getAttribute('aria-label')?.startsWith(`${name}:`))) as HTMLElement;
const text = () => screen!.container.textContent ?? '';
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

type Reply = { data: { id: string; stewards_notified: number } | null; error: { code: string; message: string } | null };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const backend = {
  grants: { 'chapter-a': true, 'chapter-b': true } as Record<string, boolean>,
  records: {} as Record<string, { count: number }>,
  calls: [] as { chapter: string; grantAtAction: boolean; lesson: string }[],
  refuse: false,
  hold: null as ReturnType<typeof deferred<Reply>> | null,
};
// Authority is deliberately independent from the earlier UI read. The real
// requestMobileSteward adapter calls this offline RPC at action time.
const fakeClient = {
  rpc: async (name: string, args: { p_lesson_id: string }): Promise<Reply> => {
    if (name !== 'request_member_steward') throw new Error(`Unexpected fixture RPC: ${name}`);
    const chapter = app.chapter;
    const grantAtAction = backend.grants[chapter] === true && !backend.refuse;
    backend.calls.push({ chapter, grantAtAction, lesson: args.p_lesson_id });
    if (backend.hold) return backend.hold.promise;
    if (backend.refuse) return { data: null, error: { code: '42501', message: 'fixture current grant refused' } };
    const count = grantAtAction ? 1 : 0;
    backend.records[chapter] = { count };
    return { data: { id: `fictional-${chapter}`, stewards_notified: count }, error: null };
  },
  from: (name: string) => { throw new Error(`Unexpected fixture table: ${name}`); },
};
function snapshot(chapter: string): LivedInRights {
  const record = backend.records[chapter];
  return {
    stewardPresence: backend.grants[chapter] ? 'named' : 'paused', articles: [],
    lessons: [{ id: 'guide-one', label: 'Weingarten', title: `Fictional guide ${chapter}`, titleEs: `Guía ficticia ${chapter}`,
      description: 'An offline fixture.', descriptionEs: 'Una prueba sin conexión.', steps: ['One', 'Two'], stepsEs: ['Uno', 'Dos'],
      script: 'I request my representative.', scriptEs: 'Solicito a mi representante.', completedSteps: [0],
      requestStatus: record ? 'requested' : null, requestNotified: record?.count ?? null }],
  };
}
async function mount(language: 'en' | 'es') {
  app.language = language;
  screen = await render(tree()); await settle();
}
const requestName = () => app.language === 'es' ? 'Solicitar un miembro del comité' : 'Request a committee member';
const statusName = () => app.language === 'es' ? 'Se solicitó apoyo del comité' : 'Committee requested';
const expectedTitle = (chapter: string) => `${app.language === 'es' ? 'Guía ficticia' : 'Fictional guide'} ${chapter}`;
const unreached = () => app.language === 'es' ? 'No se pudo avisar de tu última solicitud al comité.' : 'No committee member could be notified about your last request.';

describe.each<'ios' | 'android'>(['ios', 'android'])('mounted committee member eligibility on %s', (platform) => {
  describe.each<'en' | 'es'>(['en', 'es'])('in %s', (language) => {
    beforeEach(() => setPlatform(platform));

    it('treats the mounted available UI as prior knowledge and honors zero recipients at action time', async () => {
      await mount(language);
      expect(names()).toContain(requestName());
      backend.grants['chapter-a'] = false;
      await press(named(requestName())); await settle();
      expect(backend.calls).toEqual([{ chapter: 'chapter-a', grantAtAction: false, lesson: 'guide-one' }]);
      expect(names()).not.toContain(requestName());
      expect(text()).toContain(app.language === 'es' ? 'En tu campaña, quienes son miembros del comité todavía no pueden ver las solicitudes.' : "Your campaign's committee members can't see requests yet.");
      expect(load.progress).not.toHaveBeenCalled();
    });

    it('rechecks the mounted campaign after replacement and shows its fallback', async () => {
      await mount(language);
      backend.grants['chapter-b'] = false; app.chapter = 'chapter-b';
      await screen!.rerender(tree()); await settle();
      expect(text()).toContain(expectedTitle('chapter-b'));
      expect(text()).not.toContain(expectedTitle('chapter-a'));
      expect(names()).not.toContain(requestName());
      expect(backend.calls).toHaveLength(0);
    });

    it.each<0 | 1>([0, 1])('does not apply an old campaign request reply (%s recipients) to its replacement', async (count) => {
      await mount(language);
      const reply = deferred<Reply>(); backend.hold = reply;
      await press(named(requestName())); await settle();
      expect(backend.calls).toHaveLength(1);
      backend.grants['chapter-b'] = count === 0; app.chapter = 'chapter-b';
      await screen!.rerender(tree()); await settle();
      await act(async () => { reply.resolve({ data: { id: 'old-chapter-request', stewards_notified: count }, error: null }); });
      await settle();
      expect(text()).toContain(expectedTitle('chapter-b'));
      expect(text()).not.toContain(expectedTitle('chapter-a'));
      expect(text()).not.toContain(unreached());
      expect(names()).not.toContain(statusName());
      expect(names().includes(requestName())).toBe(count === 0);
    });

    it('ignores a late eligibility read from the replaced campaign', async () => {
      const late = deferred<LivedInRights>();
      load.rights.mockImplementationOnce(() => late.promise);
      await mount(language);
      app.chapter = 'chapter-b'; await screen!.rerender(tree()); await settle();
      await act(async () => { late.resolve({ ...snapshot('chapter-a'), stewardPresence: 'none' }); });
      await settle();
      expect(text()).toContain(expectedTitle('chapter-b'));
      expect(text()).not.toContain(expectedTitle('chapter-a'));
      expect(names()).toContain(requestName());
    });

    it('does not overwrite a fresh A→B→A read with the earlier A reply', async () => {
      await mount(language);
      const reply = deferred<Reply>(); backend.hold = reply;
      backend.grants['chapter-a'] = false;
      await press(named(requestName())); await settle();
      app.chapter = 'chapter-b'; await screen!.rerender(tree()); await settle();
      backend.grants['chapter-a'] = true; backend.records['chapter-a'] = { count: 1 };
      app.chapter = 'chapter-a'; await screen!.rerender(tree()); await settle();
      await act(async () => { reply.resolve({ data: { id: 'earlier-A-reply', stewards_notified: 0 }, error: null }); });
      await settle();
      expect(text()).toContain(expectedTitle('chapter-a'));
      expect(text()).not.toContain(unreached());
      expect(names()).toContain(statusName());
      expect(names()).not.toContain(requestName());
    });

    it('retries a refused action against the current grant rather than its cached UI state', async () => {
      await mount(language); backend.refuse = true;
      await press(named(requestName())); await settle();
      expect(backend.calls[0]!.grantAtAction).toBe(false);
      expect(names()).not.toContain(statusName());
      backend.refuse = false;
      await press(named(requestName())); await settle();
      expect(backend.calls.map((call) => call.grantAtAction)).toEqual([false, true]);
      expect(names()).toContain(statusName());
      expect(names()).not.toContain(requestName());
    });

    it('keeps a failed refresh honest and lets a retry adopt newly available coverage', async () => {
      await mount(language); backend.grants['chapter-a'] = false;
      load.rights.mockImplementationOnce(async () => { throw new Error('offline read failed'); });
      await press(named(requestName())); await settle();
      expect(text()).toContain(unreached()); expect(names()).toContain(requestName());
      backend.grants['chapter-a'] = true;
      await press(named(requestName())); await settle();
      expect(backend.calls.map((call) => call.grantAtAction)).toEqual([false, true]);
      expect(names()).toContain(statusName()); expect(text()).not.toContain(unreached());
    });
  });
});

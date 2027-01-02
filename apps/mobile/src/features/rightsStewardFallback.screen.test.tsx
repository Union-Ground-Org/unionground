// @vitest-environment jsdom
import { act, createContext, createElement as h, useContext, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HatKey } from '../lib/hatFunctions';
import { stubPlainRequire } from '../testing/plainRequire';
import { harnessApp } from '../testing/retainedDraftHarness';
import { exposedNames, press, render, setPlatform, type as typeInto, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { nativeUiText } from '../lib/nativeUiCopy';
import { contentStartInset } from '../lib/chrome';
import { QA_RETALIATION_GUIDE_NATIVE_ROUTE } from '../lib/mi1QaShared';
import type { LivedInRights } from '../services/livedIn';
import type { AppMode } from '../state/AppProvider';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';

// #13794: where no steward could receive a request (none named, none who can
// read the member, or the member is the only steward), the rights guide shows
// the website's fallback in the button's place, in English and Spanish; where
// a steward can receive it, the button sends the request as before.
const VisitContext = createContext<ReturnType<typeof useSharedDemoVisit>>(null);
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', sampleHat: null as HatKey | null, userID: 'member-a', country: 'US' as string | null, whereToFile: false }));
const device = vi.hoisted(() => new Map<string, string>());
const load = vi.hoisted(() => ({ rights: vi.fn(), request: vi.fn(), progress: vi.fn(), announce: vi.fn() }));
const nav = vi.hoisted(() => ({ canGoBack: true, back: vi.fn(), replace: vi.fn(), setOptions: vi.fn() }));

vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
// #13175: the staff survey results reached through LiveLivedInScreens draw a Pareto chart with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
type Measure = (event: { nativeEvent: { layout: { y: number } } }) => void;
const reader = vi.hoisted(() => ({ scrollTo: vi.fn(), layouts: new Map<string, Measure>() }));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return { ...native, View(props: Parameters<typeof native.View>[0] & { onLayout?: Measure }) {
    if (props.onLayout) reader.layouts.set(props.testID ?? 'section', props.onLayout);
    return h(native.View, props);
  } };
});
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  const { useImperativeHandle } = await import('react');
  return { ...ui, Screen({ scrollRef, children }: { scrollRef?: React.Ref<typeof reader>; children?: ReactNode }) {
    useImperativeHandle(scrollRef, () => reader, []);
    return h(ui.Screen, null, children);
  } };
});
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
  chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }],
  sessionRestricted: false, captureAuthenticatedSessionGuard: () => () => true, authorizedRoles: ['member'],
  dashboard: { member: { chapterID: 'chapter-a' } }, sampleHat: app.sampleHat, liveSampleBackend: app.sampleHat !== null,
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
vi.mock('../services/memberSwitches', async (original) => {
  const actual: typeof import('../services/memberSwitches') = await original();
  return { ...actual, useMemberOrganizationSwitchRead: (key: string, fallback: boolean) => {
    const value = actual.useMemberOrganizationSwitchRead(key, fallback);
    return key === 'features.rights.where_to_file' ? app.whereToFile : value;
  } };
});
vi.mock('../components/BottomSheet', () => ({ BottomSheet: ({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) => open
  ? h('div', { role: 'dialog', 'data-sheet': title }, h('button', { 'aria-label': 'Close sheet', onClick: onClose }), children) : null }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => null }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => load.announce }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), select: vi.fn(), warning: vi.fn() } }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => null, session?.user?.id ?? 'member-a'), loadMobileMemberReportCard: vi.fn() }));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(), isCalendarExportAvailable: () => false }));
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
vi.mock('../services/livedIn', () => ({
  loadMobileRightsHistory: load.rights, requestMobileSteward: load.request, saveMobileRightsProgress: load.progress,
}));

import { LiveLivedInScreen } from './LiveLivedInScreens';
import { loadWhereToFileFederalCards, loadWhereToFileStateCards, loadWhereToFileStates } from '../lib/rightsReference';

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
const tree = () => h(VisitHost, null, h(LiveLivedInScreen, { featureKey: 'rights' }));

afterAll(stubPlainRequire({ '../lib/config': { mobileConfig: { supabaseUrl: '' } } }));
let screen: Rendered | null = null;
beforeEach(() => {
  app.language = 'en'; app.sampleHat = null; app.userID = 'member-a'; app.country = 'US'; app.whereToFile = false;
  device.clear();
  load.rights.mockReset(); load.request.mockReset(); load.progress.mockReset(); load.announce.mockReset();
  nav.canGoBack = true; nav.back.mockClear(); nav.replace.mockClear(); nav.setOptions.mockClear();
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });
const names = () => exposedNames(screen!.container).map((name) => name.startsWith('Read lesson:') ? 'Read lesson' : name.startsWith('Leer lección:') ? 'Leer lección' : name);
const named = (name: string) => [...screen!.container.querySelectorAll('[aria-label]')].find((node) => node.getAttribute('aria-label') === name || (['Read lesson', 'Leer lección'].includes(name) && node.getAttribute('aria-label')?.startsWith(`${name}:`))) as HTMLElement;
const text = () => screen!.container.textContent ?? '';
const expectOneDisclaimer = (line: string) => expect(text().split(line).length - 1).toBe(1);
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
async function open(value: LivedInRights) {
  load.rights.mockResolvedValue(value);
  screen = await render(tree());
  await settle();
  await press(named(app.language === 'es' ? 'Leer lección' : 'Read lesson'));
}

describe.each<['ios' | 'android']>([['ios'], ['android']])('guide rows and step ticks on %s (#13838)', (platform) => {
  it('resumes at the saved section even when the title lays out later or changes height', async () => {
    setPlatform(platform);
    await open(rights('named'));
    await press(named('Save my place at section 2 of 2'));
    await settle();
    await press(named('All rights lessons'));
    reader.layouts.clear();
    await press(named('Continue reading'));
    await settle();
    reader.scrollTo.mockClear();
    const layout = (id: string, y: number) => act(() => reader.layouts.get(id)!({ nativeEvent: { layout: { y } } }));
    await layout('section', 510);
    expect(reader.scrollTo).not.toHaveBeenCalled();
    await layout('rights-lessons-beside-layout', 120);
    expect(reader.scrollTo).toHaveBeenLastCalledWith({ y: 630 - contentStartInset(0), animated: false });
    await layout('rights-lessons-beside-layout', 170);
    expect(reader.scrollTo).toHaveBeenLastCalledWith({ y: 680 - contentStartInset(0), animated: false });
    await layout('section', 640);
    expect(reader.scrollTo).toHaveBeenLastCalledWith({ y: 810 - contentStartInset(0), animated: false });
  });

  it('keeps the list compact and saves only the selected step, including undo', async () => {
    setPlatform(platform);
    const value = rights('named');
    load.rights.mockImplementation(async () => structuredClone(value));
    load.progress.mockImplementation(async (_writer: unknown, _id: string, steps: number[]) => { value.lessons[0]!.completedSteps = steps; });
    screen = await render(tree());
    await settle();
    expect(text()).not.toContain('I request my committee member.');
    expect(names()).not.toContain('Mark complete');
    expect(screen!.container.querySelector('[data-testid="rights-lesson-list"]')).toBeTruthy();
    await press(screen!.container.querySelector<HTMLElement>('[data-testid="rights-lesson-open-surprise-meeting"]')!);
    expect(screen!.container.querySelector('[data-testid="rights-lesson-list"]')).toBeNull();
    expect(screen!.container.querySelector('[data-testid="rights-lesson-reader"]')).toBeTruthy();
    expect(text()).toContain('I request my committee member.');
    const step = () => screen!.container.querySelector<HTMLElement>('[data-testid="rights-step-2"]')!;
    expect(step().getAttribute('aria-checked')).toBe('false');
    await press(step());
    expect(load.progress).toHaveBeenLastCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'surprise-meeting', [0, 1]);
    expect(step().getAttribute('aria-checked')).toBe('true');
    await press(step());
    expect(load.progress).toHaveBeenLastCalledWith(expect.anything(), 'surprise-meeting', [0]);
    await press(named('All rights lessons'));
    expect(text()).toContain('1 of 2 steps');
  });

  it.each([[0, 9], [0, 0, -1, 0.5, 9]].map((stored) => ({ stored })))('ignores stale stored steps $stored when showing and saving progress', async ({ stored }) => {
    setPlatform(platform);
    const value = rights('named');
    value.lessons[0]!.completedSteps = stored;
    load.rights.mockImplementation(async () => structuredClone(value));
    load.progress.mockImplementation(async (_writer: unknown, _id: string, steps: number[]) => { value.lessons[0]!.completedSteps = steps; });
    screen = await render(tree());
    await settle();

    expect(named('Read lesson').getAttribute('aria-label')).toContain('1 of 2 steps');
    await press(named('Read lesson'));
    expect(text()).toContain('1/2 STEPS');
    expect(named('Done: Ask for a committee member').getAttribute('aria-checked')).toBe('true');
    expect(named('Stay calm').getAttribute('aria-checked')).toBe('false');
    expect(load.progress).not.toHaveBeenCalled();

    await press(named('Stay calm'));
    expect(load.progress).toHaveBeenLastCalledWith(expect.anything(), 'surprise-meeting', [0, 1]);
    expect(text()).toContain('2/2 STEPS');
    await press(named('All rights lessons'));
    expect(named('Read lesson').getAttribute('aria-label')).toMatch(/\. Done$/u);

    await press(named('Read lesson'));
    await press(named('Done: Stay calm'));
    expect(load.progress).toHaveBeenLastCalledWith(expect.anything(), 'surprise-meeting', [0]);
    expect(text()).toContain('1/2 STEPS');
    expect(named('Stay calm').getAttribute('aria-checked')).toBe('false');
  });

  it('saves partial progress and reloads it after leaving the screen', async () => {
    setPlatform(platform);
    const value = rights('named');
    value.lessons[0]!.completedSteps = [];
    load.rights.mockImplementation(async () => structuredClone(value));
    load.progress.mockImplementation(async (_writer: unknown, _id: string, steps: number[]) => { value.lessons[0]!.completedSteps = steps; });
    screen = await render(tree());
    await settle();
    expect(text()).toContain('Not started');
    await press(named('Read lesson'));
    await press(named('Stay calm'));
    expect(load.progress).toHaveBeenLastCalledWith(expect.anything(), 'surprise-meeting', [1]);
    await screen!.unmount();
    screen = await render(tree());
    await settle();
    expect(text()).toContain('1 of 2 steps');
    await press(named('Read lesson'));
    expect(named('Done: Stay calm').getAttribute('aria-checked')).toBe('true');
    expect(named('Ask for a committee member').getAttribute('aria-checked')).toBe('false');
  });

  it('keeps a failed step unticked and holds repeat presses until the write settles', async () => {
    setPlatform(platform);
    await open(rights('named'));
    let fail!: (reason: Error) => void;
    load.progress.mockReturnValue(new Promise<void>((_resolve, reject) => { fail = reject; }));
    await press(named('Stay calm'));
    expect(named('Stay calm').getAttribute('aria-busy')).toBe('true');
    await press(named('Stay calm'));
    expect(load.progress).toHaveBeenCalledOnce();
    await act(async () => { fail(new Error('save refused')); });
    expect(named('Stay calm').getAttribute('aria-checked')).toBe('false');
    expect(text()).toContain('Rights history or the requested change could not be confirmed.');
    load.progress.mockResolvedValue(undefined);
    await press(named('Stay calm'));
    expect(load.progress).toHaveBeenCalledTimes(2);
  });

  it('keeps demo step ticks in the visit and never writes shared progress', async () => {
    setPlatform(platform); app.sampleHat = 'member';
    await open(rights('named'));
    await press(named('Stay calm'));
    expect(named('Done: Stay calm').getAttribute('aria-checked')).toBe('true');
    await press(named('All rights lessons'));
    expect(text()).toContain('Done');
    await press(named('Read lesson'));
    await press(named('Done: Stay calm'));
    expect(named('Stay calm').getAttribute('aria-checked')).toBe('false');
    expect(load.progress).not.toHaveBeenCalled();
    expect(load.request).not.toHaveBeenCalled();
  });
});

// #15633: a case's Where to file link opens the directory on its topic; the
// lessons on the same screen still open, and the way back never reopens it unasked.
describe.each<'ios' | 'android'>(['ios', 'android'])('Rights opened from an issue\'s Where to file link on %s', (platform) => {
  it('opens the directory once, then lessons, then the same topic again on request', async () => {
    setPlatform(platform); app.whereToFile = true;
    load.rights.mockResolvedValue(rights('named'));
    screen = await render(h(VisitHost, null, h(LiveLivedInScreen, { featureKey: 'rights', sourceID: 'where-to-file:wages' })));
    await settle();
    const sheet = () => screen!.container.querySelector<HTMLElement>('[data-sheet="Where to file"]');
    const firstCard = async () => {
      await act(async () => { await loadWhereToFileStates(); await loadWhereToFileFederalCards('en'); });
      await press(named('Delaware (DE)'));
      await act(async () => { await loadWhereToFileStateCards('DE', 'en', 'wages'); });
      const body = sheet()!.textContent;
      return body.indexOf('Unpaid wages') < body.indexOf('Labor retaliation');
    };
    expect(sheet()).toBeTruthy();
    expect(await firstCard()).toBe(true);
    await press(named('Close sheet'));
    expect(sheet()).toBeNull();
    // A change of language reads the library again; the closed sheet stays closed.
    const shown = screen;
    for (const language of ['es', 'en'] as ('en' | 'es')[]) {
      app.language = language;
      await shown.rerender(h(VisitHost, null, h(LiveLivedInScreen, { featureKey: 'rights', sourceID: 'where-to-file:wages' })));
      await settle();
      expect(shown.container.querySelector('[data-sheet]')).toBeNull();
    }

    await press(named('Read lesson'));
    expect(text()).toContain('I request my committee member.');
    await press(named('All rights lessons'));
    expect(screen.container.querySelector('[data-testid="rights-lesson-list"]')).toBeTruthy();
    expect(sheet()).toBeNull();

    await press(named('Where to file'));
    expect(sheet()).toBeTruthy();
    expect(await firstCard()).toBe(true);
    await press(named('Close sheet'));

    // The lesson's own button opens it again, twice for the same topic.
    for (let round = 0; round < 2; round += 1) {
      await press(named('Read lesson'));
      await press(named('Where to file in your state'));
      expect(sheet()).toBeTruthy();
      await press(named('Close sheet'));
      expect(sheet()).toBeNull();
    }
  });
});

const SCRIPT_LINE = 'Read the script out loud and ask for a coworker to be present; the employer may say no. Reach an organizer or, if a union is already recognized, its representative.';

// Exact SQL literal fields extracted from G10 20261211232000; no database execution.
const integratedRetaliation: LivedInRights['lessons'][number] = {
  "id": "retaliation",
  "label": "Retaliation",
  "title": "If you are punished for speaking up",
  "description": "Use this if something bad happens at work after you asked for a committee member, filed an issue, or spoke up with coworkers. Retaliation is harmful action taken against someone because they did something the law protects. The rules depend on which law applies. This guide is not legal advice.",
  "steps": [
    "Write down what happened: the date, the time, who was there and what was said.",
    "Write down what you did before it, and when: asked for a committee member, filed, or spoke up with coworkers.",
    "Keep copies of messages, schedules, notices and anything in writing.",
    "Tell the committee soon. Some deadlines are short."
  ],
  "script": "I am asking for my campaign representative. I believe this is connected to my campaign activity.",
  "titleEs": "Si te castigan por defender tus derechos",
  "descriptionEs": "Úsalo si te pasa algo malo en el trabajo después de pedir que te acompañe el comité, presentar un asunto o hablar junto con tus compañeros. La represalia es una acción dañina contra alguien porque hizo algo que la ley protege. Las reglas dependen de la ley que se aplique. Esta guía no es asesoría legal.",
  "stepsEs": [
    "Anota lo que pasó: la fecha, la hora, quién estaba y qué se dijo.",
    "Anota lo que hiciste antes, y cuándo: pediste que te acompañara el comité, presentaste un asunto o hablaste con tus compañeros.",
    "Guarda copias de mensajes, horarios, avisos y todo lo que esté por escrito.",
    "Avísale pronto al comité. Algunos plazos son cortos."
  ],
  "scriptEs": "Pido a mi representante sindical. Creo que esto tiene que ver con mi actividad sindical.",
  "completedSteps": [
    0
  ],
  "requestStatus": null
};
const integrationRights = (presence: LivedInRights['stewardPresence'], requestStatus: string | null = null): LivedInRights => ({ ...rights(presence), lessons: [{ ...integratedRetaliation, requestStatus }] });

// Check the guide and request states on both platforms in each language.
describe.each<'ios' | 'android'>(['ios', 'android'])('retaliation guide reader on %s', (platform) => {
  describe.each<'en' | 'es'>(['en', 'es'])('in %s', (language) => {
    const sourceID = new URL(QA_RETALIATION_GUIDE_NATIVE_ROUTE, 'https://fixture.invalid').searchParams.get('source')!;
    const destination = () => h(VisitHost, null, h(LiveLivedInScreen, { featureKey: 'rights', sourceID }));

    it('opens the Q&A target instead of the first guide and preserves saved steps', async () => {
      setPlatform(platform); app.language = language;
      const value = integrationRights('named');
      value.lessons.unshift(lesson());
      load.rights.mockImplementation(async () => structuredClone(value));
      load.progress.mockImplementation(async (_writer: unknown, _id: string, steps: number[]) => { value.lessons[1]!.completedSteps = steps; });
      screen = await render(destination()); await settle();
      expect(text()).toContain(language === 'es' ? integratedRetaliation.titleEs! : integratedRetaliation.title);
      expect(text()).not.toContain(lesson().title);
      expect(load.progress).not.toHaveBeenCalled();
      expect(screen.container.querySelector('[data-testid="rights-step-1"]')!.getAttribute('aria-checked')).toBe('true');
      await press(screen.container.querySelector('[data-testid="rights-step-2"]')!);
      expect(load.progress).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'retaliation', [0, 1]);
    });

    it.each(['missing', 'refused'])('keeps a %s Q&A target from opening another lesson or saving', async (reason) => {
      setPlatform(platform); app.language = language;
      if (reason === 'missing') load.rights.mockResolvedValue(rights('named'));
      else load.rights.mockRejectedValue({ code: '42501', message: 'fixture access refused' });
      screen = await render(destination()); await settle();
      const t = nativeUiText(language);
      expect(text()).toContain(reason === 'missing' ? t('That approved source is unavailable') : t('Rights history or the requested change could not be confirmed.'));
      expect(screen.container.querySelectorAll('[role="checkbox"]')).toHaveLength(0);
      expect(load.progress).not.toHaveBeenCalled();
      expect(load.request).not.toHaveBeenCalled();
    });

    it('searches the actual sixth guide and keeps per-step progress', async () => {
      setPlatform(platform); app.language = language;
      const disclaimer = nativeUiText(language)('This guide is not legal advice.');
      const value = integrationRights('named');
      load.rights.mockImplementation(async () => structuredClone(value));
      load.progress.mockImplementation(async (_writer: unknown, _id: string, steps: number[]) => { value.lessons[0]!.completedSteps = steps; });
      screen = await render(tree()); await settle();
      await typeInto(screen.container.querySelector('input')!, language === 'es' ? 'Si te castigan' : 'punished for speaking up');
      expectOneDisclaimer(disclaimer);
      expect(text()).toContain(language === 'es' ? integratedRetaliation.titleEs! : integratedRetaliation.title);
      await press(named(language === 'es' ? 'Leer lección' : 'Read lesson'));
      expectOneDisclaimer(disclaimer);
      expect(text()).toContain(language === 'es' ? integratedRetaliation.descriptionEs! : integratedRetaliation.description);
      expect(screen.container.querySelector('[data-testid="rights-step-1"]')!.getAttribute('aria-checked')).toBe('true');
      await press(screen.container.querySelector('[data-testid="rights-step-2"]')!);
      expect(load.progress).toHaveBeenLastCalledWith(expect.anything(), 'retaliation', [0, 1]);
      expect(screen.container.querySelector('[data-testid="rights-step-2"]')!.getAttribute('aria-checked')).toBe('true');
    });

    it.each<'none' | 'onlySelf' | 'paused'>(['none', 'onlySelf', 'paused'])('keeps the personal fallback for %s without an action write', async (presence) => {
      setPlatform(platform); app.language = language;
      await open(integrationRights(presence));
      const t = nativeUiText(language);
      expect(text()).toContain(language === 'es' ? integratedRetaliation.titleEs! : integratedRetaliation.title);
      expect(text()).toContain(language === 'es' ? integratedRetaliation.scriptEs! : integratedRetaliation.script);
      expect(names()).not.toContain(t('Request a committee member'));
      expect(text()).toContain(language === 'es' ? 'Lee el guion en voz alta y pide que te acompañe alguien de tu trabajo; el empleador puede negarse. Contacta a un organizador o, si ya hay un sindicato reconocido, a su representante.' : SCRIPT_LINE);
      expect(screen!.container.querySelectorAll('[role="checkbox"]')).toHaveLength(4);
      expect(names()).toContain(t('Copy the words in section {number}', { number: 2 }));
      expectOneDisclaimer(t('This guide is not legal advice.'));
      expect(load.request).not.toHaveBeenCalled(); expect(load.progress).not.toHaveBeenCalled();
    });

    it('retains a working request for valid coverage', async () => {
      setPlatform(platform); app.language = language;
      load.request.mockResolvedValue({ stewardsNotified: 1 });
      await open(integrationRights('named'));
      const t = nativeUiText(language);
      expect(names()).toContain(t('Request a committee member'));
      expect(text()).toContain(t('Only the committee members who cover you see this request.'));
      await press(named(t('Request a committee member')));
      expect(load.request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ client: expect.any(Function) }), 'retaliation');
    });

    it('keeps no-chapter help personal rather than promising a campaign committee member', async () => {
      setPlatform(platform); app.language = language;
      await open(integrationRights('noChapter'));
      const t = nativeUiText(language);
      expect(text()).toContain(t('No committee member is named for you yet.'));
      expect(text()).toContain(language === 'es' ? 'Cualquier Administrador/a de tu organización puede nombrar a alguien como miembro del comité.' : "Your organization's Admin can name a committee member.");
      expect(names()).not.toContain(t('Request a committee member'));
    });

    it.each<0 | 1>([0, 1])('handles a request count of %s without losing the reader', async (count) => {
      setPlatform(platform); app.language = language;
      const value = integrationRights('named', 'requested'); value.lessons[0]!.requestNotified = count;
      await open(value);
      const t = nativeUiText(language);
      if (count === 0) {
        expect(text()).toContain(t('No committee member could be notified about your last request.'));
        expect(names()).toContain(t('Request a committee member'));
      } else {
        expect(names()).not.toContain(t('Request a committee member'));
        expect(names()).toContain(language === 'es' ? 'Se solicitó apoyo del comité' : 'Committee requested');
      }
      expect(names()).toContain(t('Copy the words in section {number}', { number: 2 }));
      expect(screen!.container.querySelectorAll('[role="checkbox"]')).toHaveLength(4);
    });
  });
});

// #14158 (A5): before a member asks, who will see the request, then the guide's
// own words on retaliation, then the button. The link only moves the reader.
describe.each<'ios' | 'android'>(['ios', 'android'])('retaliation guide link beside the request on %s (#14158)', (platform) => {
  const openMeeting = async (value: LivedInRights) => {
    setPlatform(platform);
    load.rights.mockResolvedValue(value);
    screen = await render(tree()); await settle();
    await press(screen.container.querySelector<HTMLElement>('[data-testid="rights-lesson-open-surprise-meeting"]')!);
  };
  const both = (presence: LivedInRights['stewardPresence'], requestStatus: string | null = null): LivedInRights => {
    const value = integrationRights(presence);
    value.lessons.unshift(lesson(requestStatus));
    return value;
  };
  const link = (): HTMLElement | undefined => named(nativeUiText(app.language)('Read what the rights guide says about retaliation'));

  it.each<'en' | 'es'>(['en', 'es'])('opens the guide from the request without a write in %s', async (language) => {
    app.language = language;
    await openMeeting(both('named'));
    const t = nativeUiText(language);
    const label = t('Read what the rights guide says about retaliation');
    const who = text().indexOf(t('Only the committee members who cover you see this request.'));
    expect(who).toBeGreaterThan(text().indexOf(t('This guide is not legal advice.')));
    expect(who).toBeLessThan(text().indexOf(label));
    expect(names().indexOf(label)).toBeLessThan(names().indexOf(t('Request a committee member')));
    expectOneDisclaimer(t('This guide is not legal advice.'));

    await press(link()!); await settle();
    expect(text()).toContain(language === 'es' ? integratedRetaliation.titleEs! : integratedRetaliation.title);
    expect(text()).not.toContain('I request my committee member.');
    // The guide never links to itself, and its request stays available.
    expect(link()).toBeUndefined();
    expect(names()).toContain(t('Request a committee member'));
    expect(load.request).not.toHaveBeenCalled(); expect(load.progress).not.toHaveBeenCalled();
    await press(named(t('All rights lessons')));
    expect(screen!.container.querySelector('[data-testid="rights-lesson-list"]')).toBeTruthy();
  });

  it('opens the guide from a lesson that a citation opened', async () => {
    setPlatform(platform);
    load.rights.mockResolvedValue(both('named'));
    screen = await render(h(VisitHost, null, h(LiveLivedInScreen, { featureKey: 'rights', sourceID: 'rights:surprise-meeting' }))); await settle();
    expect(text()).toContain(lesson().title);
    await press(link()!); await settle();
    expect(text()).toContain(integratedRetaliation.title);
    expect(text()).toContain(integratedRetaliation.script);
    expect(load.request).not.toHaveBeenCalled(); expect(load.progress).not.toHaveBeenCalled();
  });

  it('stays with a request that reached nobody and can be sent again', async () => {
    const value = both('named', 'requested'); value.lessons[0]!.requestNotified = 0;
    await openMeeting(value);
    expect(names()).toContain('Request a committee member');
    expect(link()).toBeTruthy();
  });

  it.each<[string, () => LivedInRights]>([
    ['an open request', () => { const value = both('named', 'requested'); value.lessons[0]!.requestNotified = 1; return value; }],
    ['no committee member to ask', () => both('none')],
    ['no retaliation guide', () => rights('named')],
  ])('shows nothing with %s', async (_reason, value) => {
    await openMeeting(value());
    expect(text()).toContain('I request my committee member.');
    expect(link()).toBeUndefined();
  });

  it('shows nothing in demo practice, which sends no request', async () => {
    app.sampleHat = 'member';
    await openMeeting(both('named'));
    expect(names()).toContain('Practice a committee member request');
    expect(link()).toBeUndefined();
  });
});

describe('rights committee member fallback (#13794)', () => {
  it.each<['ios' | 'android']>([['ios'], ['android']])('keeps the working request where a committee member can receive it on %s', async (platform) => {
    setPlatform(platform);
    load.request.mockResolvedValue(undefined);
    await open(rights('named'));
    expect(names()).toContain('Request a committee member');
    expect(text()).not.toContain(SCRIPT_LINE);
    await press(named('Request a committee member'));
    await settle();
    expect(load.request).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'surprise-meeting');
  });

  it('keeps the request when the roster could not be read, as the website does', async () => {
    await open(rights(undefined));
    expect(names()).toContain('Request a committee member');
    await screen!.unmount(); screen = null;
    await open(rights('unknown'));
    expect(names()).toContain('Request a committee member');
  });

  it.each<['ios' | 'android', 'none' | 'onlySelf' | 'paused' | 'noChapter', string, string]>([
    ['ios', 'none', 'No committee member is named for your campaign yet.', 'Your campaign Admin can name a committee member.'],
    ['android', 'onlySelf', 'No other committee member is named for your campaign to contact.', 'Your campaign Admin can name another committee member.'],
    ['ios', 'paused', "Your campaign's committee members can't see requests yet.", 'Your campaign Admin can help a committee member finish setting up.'],
    ['android', 'noChapter', 'No committee member is named for you yet.', "Your organization's Admin can name a committee member."],
  ])('shows the fallback in place of the button on %s when presence is %s', async (platform, presence, title, who) => {
    setPlatform(platform);
    await open(rights(presence));
    expect(names()).not.toContain('Request a committee member');
    expect(text()).toContain(`${title} `);
    expect(text()).toContain(SCRIPT_LINE);
    expect(text()).toContain(who);
    // The words to say stay on the card; Mark complete and Read lesson stay too.
    expect(text()).toContain('I request my committee member.');
    expect(screen!.container.querySelectorAll('[role="checkbox"]')).toHaveLength(2);
    expect(load.request).not.toHaveBeenCalled();
  });

  it('shows the fallback in Spanish for a worker who is the only committee member', async () => {
    app.language = 'es';
    await open(rights('onlySelf'));
    expect(names()).not.toContain('Solicitar un miembro del comité');
    expect(text()).toContain('En tu campaña no hay nadie más con el rol de miembro del comité con quien comunicarte.');
    expect(text()).toContain('Lee el guion en voz alta y pide que te acompañe alguien de tu trabajo; el empleador puede negarse. Contacta a un organizador o, si ya hay un sindicato reconocido, a su representante.');
    expect(text()).not.toContain(SCRIPT_LINE);
  });

  // Ledger 1707: an open request keeps its status beside the fallback.
  it('keeps an open request status beside the fallback', async () => {
    await open(rights('none', 'requested'));
    expect(names()).toContain('Committee requested');
    expect(text()).toContain('No committee member is named for your campaign yet.');
    expect(names()).not.toContain('Request a committee member');
  });

  it('does not offer a demo practice request where no committee member could receive one', async () => {
    app.sampleHat = 'member';
    await open(rights('none'));
    expect(names()).not.toContain('Practice a committee member request');
    expect(text()).toContain('No committee member is named for your campaign yet.');
  });

  // #14158 (A3, A5): the guide says it is not legal advice, and a real request
  // says who will see it before the member asks.
  it.each<['ios' | 'android', 'en' | 'es', string, string]>([
    ['ios', 'en', 'This guide is not legal advice.', 'Only the committee members who cover you see this request.'],
    ['android', 'es', 'Esta guía no es asesoría legal.', 'Solo ven esta solicitud los miembros del comité que te cubren.'],
  ])('says the guide is not legal advice and who will see a request on %s in %s', async (platform, language, notAdvice, whoSees) => {
    setPlatform(platform);
    app.language = language;
    await open(rights('named'));
    expectOneDisclaimer(notAdvice);
    expect(text()).toContain(whoSees);
  });

  it('says who will see a request only where a real request is offered', async () => {
    await open(rights('named', 'requested'));
    expect(text()).not.toContain('Only the committee members who cover you see this request.');
    await screen!.unmount(); screen = null;
    await open(rights('none'));
    expect(text()).not.toContain('Only the committee members who cover you see this request.');
    expect(text()).toContain('This guide is not legal advice.');
    await screen!.unmount(); screen = null;
    app.sampleHat = 'member';
    await open(rights('named'));
    expect(text()).not.toContain('Only the committee members who cover you see this request.');
  });

  // #13794: the last request's notice reached nobody. The card says so with the
  // words to say, and the request is offered again.
  it.each<['ios' | 'android', 'en' | 'es', string]>([
    ['ios', 'en', 'No committee member could be notified about your last request.'],
    ['android', 'es', 'No se pudo avisar de tu última solicitud al comité.'],
  ])('says nobody was notified and offers the request again on %s in %s', async (platform, language, line) => {
    setPlatform(platform);
    app.language = language;
    const sent: LivedInRights = { ...rights('named', 'requested'), lessons: [{ ...lesson('requested'), requestNotified: 0 }] };
    await open(sent);
    expect(text()).toContain(line);
    expect(names()).toContain(language === 'es' ? 'Solicitar un miembro del comité' : 'Request a committee member');
  });

  it('shows the answer of a request that just reached nobody, and keeps one that reached someone open', async () => {
    load.request.mockResolvedValue({ stewardsNotified: 0 });
    load.rights.mockResolvedValueOnce(rights('named')).mockResolvedValue({ ...rights('named', 'requested'), lessons: [{ ...lesson('requested'), requestNotified: 0 }] });
    screen = await render(tree());
    await settle();
    await press(named('Read lesson'));
    await press(named('Request a committee member'));
    await settle();
    expect(text()).toContain('No committee member could be notified about your last request.');
    expect(names()).toContain('Request a committee member');
    await screen!.unmount(); screen = null;
    load.rights.mockReset();
    await open({ ...rights('named', 'requested'), lessons: [{ ...lesson('requested'), requestNotified: 2 }] });
    expect(text()).not.toContain('No committee member could be notified about your last request.');
    expect(names()).not.toContain('Request a committee member');
  });
});


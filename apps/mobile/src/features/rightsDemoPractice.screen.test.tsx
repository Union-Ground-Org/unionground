// @vitest-environment jsdom
import { act, createContext, createElement as h, useContext, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HatKey } from '../lib/hatFunctions';
import { stubPlainRequire } from '../testing/plainRequire';
import { harnessApp } from '../testing/retainedDraftHarness';
import { exposedNames, press, render, setPlatform, type as typeInto, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import type { LivedInRights } from '../services/livedIn';
import type { AppMode } from '../state/AppProvider';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';
import { PinnedHeaderScreen } from '../components/PinnedHeader';
import { RIGHTS_GUIDE_TITLE } from '../lib/featureCatalog';

// BUG-UNIONGROUND-PHONE-DEMO-WEINGARTEN-INHERITS-SHARED-REQUEST-20261125
// (iPhone walk row NEW2-5; Refs #9776): every phone demo visitor signs in as
// the same shared persona, so the persona's stored steward request showed as
// already sent and a fresh request was a real write from the shared account.
// A demo visit now practises the request in visit state, as Home's read marks
// do (#9827); a member outside the demo still sends the real request.
const VisitContext = createContext<ReturnType<typeof useSharedDemoVisit>>(null);
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', sampleHat: null as HatKey | null, userID: 'member-a', country: 'US' as string | null }));
const device = vi.hoisted(() => new Map<string, string>());
const load = vi.hoisted(() => ({ rights: vi.fn(), request: vi.fn(), progress: vi.fn(), announce: vi.fn(), copy: vi.fn(), clipboardRead: vi.fn(), clipboardUnavailable: false }));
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

const PRACTISE = 'Practice a committee member request';
const DONE = 'Practice only: nothing was sent from the demo. In your own account, this asks a committee member to contact you.';
// The shared persona already holds a request from an earlier visitor.
const rights = (requestStatus: string | null): LivedInRights => ({
  lessons: [{
    id: 'surprise-meeting', label: 'Weingarten', title: 'Surprise disciplinary meeting', description: 'Ask for a committee member before an investigatory meeting.',
    steps: ['Ask for a committee member', 'Stay calm'], script: 'I request my committee member.', completedSteps: [0], requestStatus,
  }],
  articles: [],
});

// The visit lives above the screen, as AppProvider holds it, so leaving the
// rights screen and coming back keeps this visit's practice.
// The signed-in mode comes from the shared signed-in fixture.
const SIGNED_IN = harnessApp().mode as AppMode;
function VisitHost({ children }: { children: ReactNode }) {
  const visit = useSharedDemoVisit(SIGNED_IN, app.userID, app.sampleHat);
  return h(VisitContext.Provider, { value: visit }, children);
}
function tree(showScreen = true, sourceID?: string, withHeader = false) {
  const body = showScreen ? h(LiveLivedInScreen, { featureKey: 'rights', sourceID }) : null;
  return h(VisitHost, null, withHeader ? h(PinnedHeaderScreen, { language: 'en', screenName: RIGHTS_GUIDE_TITLE[app.language] }, body) : body);
}

afterAll(stubPlainRequire({ '../lib/config': { mobileConfig: { supabaseUrl: '' } }, 'react-native': {
  get Clipboard() {
    if (load.clipboardUnavailable) throw new Error('Clipboard is not installed');
    return { setString: load.copy, getString: load.clipboardRead };
  },
} }));
let screen: Rendered | null = null;
beforeEach(() => {
  app.language = 'en'; app.sampleHat = null; app.userID = 'member-a'; app.country = 'US';
  device.clear();
  load.rights.mockReset(); load.request.mockReset(); load.progress.mockReset(); load.announce.mockReset();
  load.copy.mockReset(); load.clipboardRead.mockReset(); load.clipboardUnavailable = false;
  nav.canGoBack = true; nav.back.mockClear(); nav.replace.mockClear(); nav.setOptions.mockClear();
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });
const names = () => exposedNames(screen!.container).map((name) => name.startsWith('Read lesson:') ? 'Read lesson' : name.startsWith('Leer lección:') ? 'Leer lección' : name);
const named = (name: string) => [...screen!.container.querySelectorAll('[aria-label]')].find((node) => node.getAttribute('aria-label') === name || (['Read lesson', 'Leer lección'].includes(name) && node.getAttribute('aria-label')?.startsWith(`${name}:`))) as HTMLElement;
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
async function open(requestStatus: string | null, { sourceID, withHeader = false, list = false }: { sourceID?: string; withHeader?: boolean; list?: boolean } = {}) {
  load.rights.mockResolvedValue(rights(requestStatus));
  screen = await render(tree(true, sourceID, withHeader));
  await settle();
  if (!list && !withHeader && !sourceID && app.country === 'US') await press(named(app.language === 'es' ? 'Leer lección' : 'Read lesson'));
}

describe.each<'ios' | 'android'>(['ios', 'android'])('explicit Say this Copy on %s', (os) => {
  it.each<'en' | 'es'>(['en', 'es'])('writes only the displayed words in %s without a clipboard read or a shared write', async (language) => {
    setPlatform(os); app.language = language; app.sampleHat = 'member';
    const value = rights(null); value.lessons[0]!.scriptEs = 'Solicito mi miembro del comité.';
    load.rights.mockResolvedValue(value); screen = await render(tree()); await settle();
    await press(named(language === 'es' ? 'Leer lección' : 'Read lesson'));
    expect(load.copy).not.toHaveBeenCalled();
    await press(named(app.language === 'es' ? 'Copiar las palabras de la sección 2' : 'Copy the words in section 2'));
    expect(load.copy).toHaveBeenCalledExactlyOnceWith(language === 'es' ? 'Solicito mi miembro del comité.' : 'I request my committee member.');
    expect(load.clipboardRead).not.toHaveBeenCalled(); expect(load.request).not.toHaveBeenCalled(); expect(load.progress).not.toHaveBeenCalled();
    expect(screen!.container.textContent).toContain(language === 'es' ? 'Se solicitó copiar.' : 'Copy requested.');
    expect(screen!.container.textContent).not.toMatch(/Copied\.|Copiado\./);
    app.language = language === 'es' ? 'en' : 'es'; await screen!.rerender(tree());
    expect(screen!.container.textContent).not.toMatch(/Copy requested\.|Se solicitó copiar\./);
  });

  it('reports a missing native module without a false success', async () => {
    setPlatform(os); await open(null); load.clipboardUnavailable = true;
    await press(named(app.language === 'es' ? 'Copiar las palabras de la sección 2' : 'Copy the words in section 2'));
    expect(screen!.container.textContent).toContain("Copy isn't available on this build.");
    expect(screen!.container.textContent).not.toContain('Copy requested.');
    expect(load.copy).not.toHaveBeenCalled(); expect(load.clipboardRead).not.toHaveBeenCalled();
  });

  it('drops a receipt when the words or account change and handles a refused write', async () => {
    setPlatform(os); const value = rights(null); load.rights.mockResolvedValue(value);
    screen = await render(tree()); await settle(); await press(named('Read lesson'));
    await press(named('Copy the words in section 2'));
    value.lessons[0]!.script = 'Please pause this fictional meeting.';
    await screen!.rerender(tree());
    expect(screen!.container.textContent).not.toContain('Copy requested.');
    await press(named('Copy the words in section 2'));
    expect(load.copy).toHaveBeenLastCalledWith('Please pause this fictional meeting.');
    app.userID = 'member-b'; await screen!.rerender(tree()); await settle();
    expect(screen!.container.textContent).not.toContain('Copy requested.');
    const read = named('Read lesson'); if (read) await press(read);
    load.copy.mockImplementationOnce(() => { throw new Error('Native write refused'); });
    await press(named('Copy the words in section 2'));
    expect(screen!.container.textContent).toContain("Copy isn't available on this build.");
    expect(screen!.container.textContent).not.toContain('Copy requested.'); expect(load.clipboardRead).not.toHaveBeenCalled();
  });
});

it.each<'ios' | 'android'>(['ios', 'android'])('filters guides without changing progress or demo practice on %s', async (platform) => {
  setPlatform(platform); app.sampleHat = 'member';
  await open(null, { list: true });
  const search = screen!.container.querySelector('input[aria-label="Search guides"]')!;
  await typeInto(search, 'no matching guide');
  expect(screen!.container.querySelector('[data-testid="rights-lesson-open-surprise-meeting"]')).toBeNull();
  expect(screen!.container.textContent).toContain('No guides match.');
  await typeInto(search, 'stay calm');
  expect(screen!.container.querySelector('[data-testid="rights-lesson-open-surprise-meeting"]')).toBeTruthy();
  await press(named('Read lesson'));
  expect(named('Done: Ask for a committee member')).toBeTruthy();
  expect(load.progress).not.toHaveBeenCalled(); expect(load.request).not.toHaveBeenCalled();
});

// #12816 (ios-coordinator-034, ios-steward-395): lesson steps were typed ✓ and ○
// characters. Each step is a check-box row whose name says when it is done.
it.each<['en' | 'es', string]>([['en', 'Done'], ['es', 'Listo']])('names a finished lesson step as done in %s', async (language, done) => {
  app.language = language;
  await open(null);
  expect(named(`${done}: Ask for a committee member`)).toBeTruthy();
  expect(named('Stay calm')).toBeTruthy();
  expect(screen!.container.textContent).not.toMatch(/[✓○] (Ask for a steward|Stay calm)/u);
});

it.each<['en' | 'es', string | null, string]>([
  ['en', 'CA', 'No local rights lessons are available for your organization yet.'],
  ['es', 'MX', 'Todavía no hay lecciones sobre derechos locales para tu organización.'],
  ['en', null, 'No local rights lessons are available for your organization yet.'],
])('withholds US lessons in %s when the organization country is %s', async (language, country, notice) => {
  app.language = language; app.country = country;
  await open(null);
  expect(screen!.container.textContent).toContain(notice);
  expect(screen!.container.textContent).not.toContain('Surprise disciplinary meeting');
  expect(names()).not.toContain('Read lesson');
});

it('stops showing a linked US lesson when the organization country changes', async () => {
  const sourceID = 'rights:surprise-meeting';
  await open(null, { sourceID });
  expect(screen!.container.textContent).toContain('Surprise disciplinary meeting');
  app.country = 'CA';
  await screen!.rerender(tree(true, sourceID));
  expect(screen!.container.textContent).not.toContain('Surprise disciplinary meeting');
  expect(screen!.container.textContent).toContain('That approved source is unavailable');
});

it.each<['ios' | 'android', 'en' | 'es', string]>([
  ['ios', 'en', 'Organizing rights'],
  ['android', 'es', 'Derechos de organización'],
])('shows the rights name used by the onboarding shortcut on %s in %s', async (platform, language, title) => {
  setPlatform(platform);
  app.sampleHat = 'member';
  app.language = language;
  await open(null, { list: true });
  const headings = [...screen!.container.querySelectorAll('[role="heading"]')].map((heading) => heading.textContent);
  expect(headings[0]).toBe(title);
});

// #11607: a lesson row carries its Spanish text beside the English; the
// screen reads it in the language on screen and switches without a reload.
it.each<['ios' | 'android']>([['ios'], ['android']])('shows the lesson in Spanish on %s when the visitor chose Spanish', async (platform) => {
  setPlatform(platform);
  app.sampleHat = 'member';
  const lessonRow: LivedInRights['lessons'][number] = {
    id: 'surprise-meeting', label: 'Weingarten', title: 'Surprise disciplinary meeting', description: 'Ask for a committee member before an investigatory meeting.',
    steps: ['Ask for a committee member', 'Stay calm'], script: 'I request my committee member.', completedSteps: [0], requestStatus: null,
    titleEs: 'Reunión disciplinaria sorpresa',
    descriptionEs: 'Pide un miembro del comité antes de una reunión de investigación.',
    stepsEs: ['Pide un miembro del comité', 'Mantén la calma'],
    scriptEs: 'Solicito mi miembro del comité.',
  };
  const bilingual: LivedInRights = { lessons: [lessonRow], articles: [] };
  load.rights.mockResolvedValue(bilingual);
  app.language = 'es';
  screen = await render(tree());
  await settle();
  const spanish = screen!.container.textContent ?? '';
  expect(spanish).toContain('Reunión disciplinaria sorpresa');
  expect(spanish).not.toContain('Solicito mi miembro del comité.');
  await press(named('Leer lección'));
  expect(screen!.container.textContent).toContain('Solicito mi miembro del comité.');
  expect(spanish).not.toContain('Surprise disciplinary meeting');

  app.language = 'en';
  await screen!.rerender(tree());
  await settle();
  expect(screen!.container.textContent).toContain('Surprise disciplinary meeting');
  expect(lessonRow.title).toBe('Surprise disciplinary meeting');
});

it('resumes a Spanish saved place after reloading the bilingual lesson', async () => {
  app.language = 'es';
  const data = rights(null);
  data.lessons[0] = { ...data.lessons[0]!, titleEs: 'Reunión disciplinaria sorpresa',
    stepsEs: ['Pide un miembro del comité', 'Mantén la calma'], scriptEs: 'Solicito mi miembro del comité.' };
  load.rights.mockImplementation(async () => structuredClone(data));
  screen = await render(tree());
  await settle();
  await press(named('Leer lección'));
  // Ledger 992: each Save my place names its own section for screen readers.
  const saveButtons = ['Guardar mi posición en los pasos', 'Guardar mi posición en la sección 2 de 2']
    .map((name) => screen!.container.querySelector<HTMLElement>(`[aria-label="${name}"]`));
  expect(saveButtons.every(Boolean)).toBe(true);
  expect(screen!.container.querySelectorAll('[aria-label="Guardar mi posición"]')).toHaveLength(0);
  expect(screen!.container.textContent?.split('Guardar mi posición')).toHaveLength(3);
  await press(saveButtons[1]!);
  await settle();
  expect(load.announce).toHaveBeenCalledWith('Posición guardada. Continúa leyendo desde la lista de derechos.');
  await press(named('Todas las lecciones sobre derechos'));
  await press(named('Continuar leyendo'));
  await settle();
  expect(load.rights).toHaveBeenCalledTimes(2);
  expect(screen!.container.textContent).toContain('Se reanudó en tu posición guardada.');
  expect(screen!.container.textContent).toContain('Solicito mi miembro del comité.CopiarTu posición guardada está aquí.');
  expect(load.progress).not.toHaveBeenCalled();
});

it.each<['en' | 'es', 'en' | 'es']>([['en', 'es'], ['es', 'en']])('resumes the same script section when switching from %s to %s', async (before, after) => {
  const data = rights(null);
  data.lessons[0] = { ...data.lessons[0]!, titleEs: 'Reunión disciplinaria sorpresa',
    stepsEs: ['Pide un miembro del comité', 'Mantén la calma'], scriptEs: 'Solicito mi miembro del comité.' };
  load.rights.mockImplementation(async () => structuredClone(data));
  app.language = before;
  screen = await render(tree());
  await settle();
  await press(named(before === 'es' ? 'Leer lección' : 'Read lesson'));
  const names = before === 'es'
    ? ['Guardar mi posición en los pasos', 'Guardar mi posición en la sección 2 de 2']
    : ['Save my place at the steps', 'Save my place at section 2 of 2'];
  const buttons = names.map((name) => screen!.container.querySelector<HTMLElement>(`[aria-label="${name}"]`));
  expect(buttons.every(Boolean)).toBe(true);
  await press(buttons[1]!);
  await settle();
  await press(named(before === 'es' ? 'Todas las lecciones sobre derechos' : 'All rights lessons'));
  const snapshot = [...device.values()];

  app.language = after;
  await screen!.rerender(tree());
  await press(named(after === 'es' ? 'Continuar leyendo' : 'Continue reading'));
  await settle();
  const content = screen!.container.textContent;
  expect(content).toContain(after === 'es' ? 'Se reanudó en tu posición guardada.' : 'Resumed at your saved place.');
  expect(content).toContain(after === 'es'
    ? 'Solicito mi miembro del comité.CopiarTu posición guardada está aquí.' : 'I request my committee member.CopyYour saved place is here.');
  expect([...device.values()]).toEqual(snapshot);
  expect(load.progress).not.toHaveBeenCalled();
});

it('uses the organization name for the rights screen heading', async () => {
  load.rights.mockResolvedValue(rights(null));
  screen = await render(h(VisitHost, null, h(LiveLivedInScreen, { featureKey: 'rights', rightsLabel: 'Contract & rights' })));
  await settle();

  const headings = [...screen.container.querySelectorAll('[role="heading"]')].map((heading) => heading.textContent);
  expect(headings[0]).toBe('Contract & rights');
  expect(headings).not.toContain('Organizing rights');
});

describe('Back from a rights lesson in the demo', () => {
  const platforms: Array<Parameters<typeof setPlatform>[0]> = ['ios', 'android'];

  it.each(platforms)('returns from a list-opened lesson to its list on %s', async (platform) => {
    setPlatform(platform); app.sampleHat = 'member';
    await open(null, { withHeader: true });
    await press(named('Read lesson'));
    expect(names()).toContain('All rights lessons');
    if (platform === 'ios') expect(nav.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });

    await press(named('Back'));

    expect(nav.back).not.toHaveBeenCalled();
    expect(names()).toContain('Read lesson');
    expect(names()).not.toContain('All rights lessons');
    if (platform === 'ios') expect(nav.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
    await press(named('Back'));
    expect(nav.back).toHaveBeenCalledOnce();
  });

  it.each(platforms)('announces Back for a lesson opened from a cold rights list on %s', async (platform) => {
    setPlatform(platform); app.sampleHat = 'member'; nav.canGoBack = false;
    await open(null, { withHeader: true });
    expect(names()).toContain('Home');
    await press(named('Read lesson'));
    expect(names()).toContain('All rights lessons');
    expect(names()).toContain('Back');
    expect(names()).not.toContain('Home');

    await press(named('Back'));
    expect(names()).toContain('Read lesson');
    expect(nav.replace).not.toHaveBeenCalled();
    expect(names()).toContain('Home');
    await press(named('Home'));
    expect(nav.replace).toHaveBeenCalledWith('/(tabs)/home');
  });

  it('lets the router return to Compass from a source link', async () => {
    app.sampleHat = 'member';
    await open(null, { sourceID: 'rights:surprise-meeting', withHeader: true });
    expect(names()).toContain('All rights sources');

    await press(named('Back'));

    expect(nav.back).toHaveBeenCalledOnce();
    expect(nav.setOptions).not.toHaveBeenCalled();
  });
});

describe.each(['ios', 'android'] as const)('rights committee member request in a shared demo visit on %s', (os) => {
  it('offers a fresh demo visit the request although the shared persona has a stored one', async () => {
    setPlatform(os); app.sampleHat = 'member';
    await open('requested');
    expect(names()).toContain(PRACTISE);
    expect(named(PRACTISE).getAttribute('aria-disabled')).not.toBe('true');
    expect(names()).not.toContain('Committee requested');
    expect(screen!.container.textContent).toContain('Demo practice: step ticks and the committee request stay in this visit, and nothing is sent or saved.');
  });

  it('confirms the practice within the visit and calls no write', async () => {
    setPlatform(os); app.sampleHat = 'member';
    await open(null);
    await press(named(PRACTISE));
    await settle();
    expect(load.request).not.toHaveBeenCalled();
    expect(load.rights).toHaveBeenCalledTimes(1);
    expect(names()).toContain('Practice request made');
    expect(screen!.container.textContent).toContain(DONE);
    expect(load.announce).toHaveBeenCalledWith(DONE);
    // Leaving the screen and coming back keeps this visit's practice.
    await screen!.rerender(tree(false));
    await screen!.rerender(tree());
    await settle();
    if (named(app.language === 'es' ? 'Leer lección' : 'Read lesson')) await press(named(app.language === 'es' ? 'Leer lección' : 'Read lesson'));
    expect(names()).toContain('Practice request made');
    expect(load.request).not.toHaveBeenCalled();
  });

  it('starts the next visit ready to try it again', async () => {
    setPlatform(os); app.sampleHat = 'member';
    await open('requested');
    await press(named(PRACTISE));
    await settle();
    expect(names()).toContain('Practice request made');
    // Another role in the demo is another visit of the shared persona.
    app.sampleHat = 'steward';
    await screen!.rerender(tree());
    app.sampleHat = 'member';
    await screen!.rerender(tree());
    await settle();
    if (named(app.language === 'es' ? 'Leer lección' : 'Read lesson')) await press(named(app.language === 'es' ? 'Leer lección' : 'Read lesson'));
    expect(names()).toContain(PRACTISE);
    expect(load.request).not.toHaveBeenCalled();
  });

  it('says it is practice in Spanish', async () => {
    setPlatform(os); app.sampleHat = 'member'; app.language = 'es';
    await open('requested');
    expect(names()).toContain('Practicar una solicitud al comité');
    expect(screen!.container.textContent).toContain('Práctica de demostración: los pasos marcados y la solicitud al comité se quedan en esta visita, y no se envía ni se guarda nada.');
    await press(named('Practicar una solicitud al comité'));
    await settle();
    expect(names()).toContain('Solicitud de práctica hecha');
    expect(screen!.container.textContent).toContain('Solo práctica: no se envió nada desde la demostración.');
    expect(load.request).not.toHaveBeenCalled();
  });

  it('still sends the real request for a signed-in worker outside the demo', async () => {
    setPlatform(os);
    load.request.mockResolvedValue(undefined);
    await open(null);
    expect(names()).not.toContain(PRACTISE);
    expect(screen!.container.textContent).not.toContain('Demo practice');
    load.rights.mockResolvedValue(rights('requested'));
    await press(named('Request a committee member'));
    await settle();
    expect(load.request).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'surprise-meeting');
    expect(names()).toContain('Committee requested');
  });

  it('keeps a worker\'s own stored request shown as sent outside the demo', async () => {
    setPlatform(os);
    await open('requested');
    expect(names()).toContain('Committee requested');
    expect(names()).not.toContain('Request a committee member');
  });
});

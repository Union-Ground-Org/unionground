// @vitest-environment jsdom
import { act, createContext, createElement as h, useContext, type ComponentProps, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HatKey } from '../lib/hatFunctions';
import type { FeatureKey } from '../lib/featureCatalog';
import type { AlertButton } from 'react-native';
import { stubPlainRequire } from '../testing/plainRequire';
import { harnessApp } from '../testing/retainedDraftHarness';
import { exposedNames, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import type { LivedInChapter, LivedInChapterDocument, LivedInEvent, LivedInRights, checkInMobileEvent, setMobileEventRsvp } from '../services/livedIn';
import type { AppMode } from '../state/AppProvider';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';

// BUG-UNIONGROUND-PHONE-DEMO-SHARED-WRITES-INHERITED-BY-NEXT-VISITOR-20261125
// (Refs #10127): every phone demo visitor signs in as the same shared persona,
// so Mark complete on a rights lesson, an event RSVP, an event check-in and a
// briefing's Mark read were real writes the next visitor inherited. A demo
// visit now keeps each one in visit state, as the Weingarten request does
// (#10141); a member outside the demo still saves for real.
const VisitContext = createContext<ReturnType<typeof useSharedDemoVisit>>(null);
const app = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es', sampleHat: null as HatKey | null, userID: 'member-a', storePractice: false,
  practicePath: '/feature/events',
}));
const load = vi.hoisted(() => ({
  rights: vi.fn(), progress: vi.fn(), request: vi.fn(), events: vi.fn(), scan: vi.fn(),
  rsvp: vi.fn<typeof setMobileEventRsvp>(), checkIn: vi.fn<typeof checkInMobileEvent>(),
  chapter: vi.fn<() => Promise<LivedInChapter>>(), chapterDocument: vi.fn<() => Promise<LivedInChapterDocument>>(),
  markRead: vi.fn(), announce: vi.fn(), restartAlert: vi.fn<(title: string, message?: string, buttons?: AlertButton[]) => void>(),
}));

vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
// #13175: the staff survey results reached through LiveLivedInScreens draw a Pareto chart with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  type NativePressableProps = ComponentProps<typeof native.Pressable> & { accessibilityValue?: { text?: string } };
  return {
    ...native,
    Alert: { alert: load.restartAlert },
    Pressable: ({ accessibilityValue, ...props }: NativePressableProps) =>
      h('div', { 'data-native-accessibility-value': accessibilityValue?.text }, h(native.Pressable, props)),
  };
});
// Keep the actual Button and its accessibility props on the native stand-in.
type UiModule = typeof import('../components/ui');
vi.mock('../components/ui', async (original) => ({
  ...(await import('../testing/uiStandIn')),
  Button: (await original<UiModule>()).Button,
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../lib/config', () => ({ mobileConfig: { supabaseUrl: '' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }), usePathname: () => app.practicePath }));
vi.mock('../lib/storeDemo', () => ({ offersStoreDemo: () => app.storePractice }));
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: () => {} }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', captureAccountSessionGuard: () => () => true,
  memberLanguage: app.language, session: { user: { id: app.userID }, access_token: 'fixture-a' }, organizationID: 'org-a',
  regionalFormats: { country: 'US', dateOrder: 'MDY', clock: 'h12' },
  chapterMemberships: [{ chapterID: 'chapter-a', selected: true }],
  sessionRestricted: false, captureAuthenticatedSessionGuard: () => () => true, authorizedRoles: ['member'], chapterRoles: [], organizationRoles: [],
  dashboard: { member: { chapterID: 'chapter-a', language: app.language } }, sampleHat: app.sampleHat, liveSampleBackend: app.sampleHat !== null,
  sharedDemoVisit: useContext(VisitContext),
}) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../components/PinnedHeader', () => ({ usePinnedHeaderChrome: () => null }));
// The pinned Semgrep parser refuses an inline import type as a generic argument.
type RightsResumeReadingModule = typeof import('./RightsResumeReading');
vi.mock('./RightsResumeReading', async (original) => ({
  ...(await original<RightsResumeReadingModule>()),
  useRightsBookmark: () => ({ available: true, bookmark: null, readFailed: false, save: vi.fn(), clear: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('./TaskDocumentHandoffProvider', () => ({ useTaskDocumentHandoff: () => ({ active: false, pending: null }) }));
vi.mock('./WorkFilterPresetsCard', () => ({ WorkFilterButton: () => null, WorkFilterPresetsCard: () => null }));
vi.mock('./guideLayers/GuideLayers', async () => {
  return {
    NativeFeatureGuide: () => null,
    NativeCoachMark: () => null,
    NativeOrgStartGuide: () => null,
  };
});
vi.mock('./ScheduleMeetingCard', () => ({ ScheduleMeetingCard: () => null }));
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
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => null, session?.user?.id ?? 'member-a'),
  loadMobileMemberReportCard: vi.fn(),
  createCapturedSessionRpcClient: () => ({ rpc: async () => ({ error: null, data: { released: true,
    organization: { timeZone: 'America/New_York' }, chapters: [{ chapterId: 'chapter-a', timeZone: 'America/Chicago' }],
    memberClock: { chapterId: 'chapter-a', timeZone: 'America/Los_Angeles' },
  } }) }),
}));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(), isCalendarExportAvailable: () => false }));
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
vi.mock('../services/livedIn', () => ({
  loadMobileRightsHistory: load.rights, saveMobileRightsProgress: load.progress, requestMobileSteward: load.request,
  loadMobileEventsHistory: load.events, setMobileEventRsvp: load.rsvp, checkInMobileEvent: load.checkIn, scanMobileEventCheckin: load.scan,
  describeEventActionRefusal: () => 'refused', scanCheckinRefusalCopy: () => 'refused', prepareAuthorizedEventCalendarExport: vi.fn(),
  loadMobileChapterHistory: load.chapter, markMobileBroadcastRead: load.markRead, loadMobileChapterDocument: load.chapterDocument,
}));

import { LiveLivedInScreen } from './LiveLivedInScreens';

const KEPT = 'Practice only: kept for this demo visit, and nothing was saved.';
// Starts within the hour, so RSVP and check-in are both open.
const event = (patch: Partial<LivedInEvent> = {}): LivedInEvent => ({
  id: 'event-1', chapterID: 'chapter-a', title: 'Campaign meeting', summary: '', startsAt: new Date(Date.now() + 60 * 60 * 1_000).toISOString(),
  endsAt: null, eventKind: 'meeting', eventDate: null, location: 'Hall', cancelled: false, cancellationReason: null,
  rsvp: null, checkedInAt: null, checkInOffered: true, rsvpOpen: true, ...patch,
});
const chapter = (readAt: string | null = null): LivedInChapter => ({
  documents: [], records: [],
  broadcasts: [{ id: 'briefing-1', sender: 'Campaign office', title: 'Contract update', body: 'Bargaining resumes Monday.', publishedAt: '2026-11-24T05:15:00Z', readAt }],
});
const rights = (): LivedInRights => ({
  lessons: [{ id: 'surprise-meeting', label: 'Weingarten', title: 'Surprise disciplinary meeting', description: 'Ask for a committee member.',
    steps: ['Ask for a committee member', 'Stay calm'], script: 'I request my committee member.', completedSteps: [0], requestStatus: null }],
  articles: [],
});

// The visit lives above the screen, as AppProvider holds it.
const SIGNED_IN = harnessApp().mode as AppMode;
function VisitHost({ children }: { children: ReactNode }) {
  const visit = useSharedDemoVisit(SIGNED_IN, app.userID, app.sampleHat);
  return h(VisitContext.Provider, { value: visit }, children);
}
let feature: FeatureKey = 'events';
const tree = (showScreen = true) => h(VisitHost, null, showScreen ? h(LiveLivedInScreen, { featureKey: feature }) : null);

afterAll(stubPlainRequire({ '../lib/config': { mobileConfig: { supabaseUrl: '' } } }));
let screen: Rendered | null = null;
beforeEach(() => {
  app.language = 'en'; app.sampleHat = null; app.userID = 'member-a';
  app.storePractice = false;
  app.practicePath = '/feature/events';
  for (const mock of Object.values(load)) mock.mockReset();
  load.events.mockResolvedValue([event()]);
  load.chapter.mockResolvedValue(chapter());
  load.rights.mockResolvedValue(rights());
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });
const names = () => exposedNames(screen!.container);
// As a person reads it, without the unseen character that holds a role name together.
const text = () => (screen!.container.textContent ?? '').replaceAll('\u2060', '');
const named = (name: string) => [...screen!.container.querySelectorAll('[aria-label]')].find((node) => node.getAttribute('aria-label') === name) as HTMLElement;
const rsvpControl = (role: 'button' | 'radio', choice: string, title?: string) =>
  [...screen!.container.querySelectorAll<HTMLElement>(`[role="${role}"]`)]
    .find((node) => node.getAttribute('aria-label') === choice
      && node.parentElement?.getAttribute('data-native-accessibility-value') === (title ?? null)
      && !node.closest('[aria-hidden="true"]'));
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
async function open(key: FeatureKey) {
  feature = key;
  screen = await render(tree());
  await settle();
}
async function reopen() {
  await screen!.rerender(tree(false));
  await screen!.rerender(tree());
  await settle();
}
const typeCode = (value: string) => type(named('Check-in code for Campaign meeting'), value);

const rsvpCases: ['ios' | 'android', 'en' | 'es', 'button' | 'radio', string, string][] = [
  ['ios', 'en', 'button', 'Going', "Can't go"],
  ['ios', 'es', 'button', 'Asistiré', 'No puedo asistir'],
  ['android', 'es', 'radio', 'Asistiré', 'No puedo asistir'],
];

it.each(rsvpCases)('exposes %s %s RSVP choices as %ss with their current selection', async (os, language, role, going, notGoing) => {
  setPlatform(os);
  app.sampleHat = 'member'; app.language = language;
  load.events.mockResolvedValue([
    event({ rsvp: 'going' }),
    ...(os === 'ios' ? [event({ id: 'event-2', title: 'Budget meeting' })] : []),
  ]);
  await open('events');
  const title = os === 'ios' ? 'Campaign meeting' : undefined;
  // #10918: a radio's choice is `checked` on Android (TalkBack reads only
  // that) and `selected` on iOS.
  const state = role === 'radio' && os === 'android' ? 'aria-checked' : 'aria-selected';
  const yes = rsvpControl(role, going, title);
  const no = rsvpControl(role, notGoing, title);
  expect(yes?.getAttribute(state)).toBe('true');
  expect(no?.getAttribute(state)).toBe('false');
  await press(no!);
  await settle();
  expect(rsvpControl(role, going, title)?.getAttribute(state)).toBe('false');
  expect(rsvpControl(role, notGoing, title)?.getAttribute(state)).toBe('true');
  if (os === 'ios') expect(rsvpControl(role, notGoing, 'Budget meeting')?.getAttribute(state)).toBe('false');
  expect(load.rsvp).not.toHaveBeenCalled();
});

it('names the meeting on the remaining iOS withdrawal button once replies close', async () => {
  setPlatform('ios');
  app.sampleHat = 'member';
  load.events.mockResolvedValue([event({ rsvp: 'going', rsvpOpen: false })]);
  await open('events');
  expect(names()).not.toContain('Going');
  const withdraw = rsvpControl('button', "Can't go", 'Campaign meeting');
  expect(withdraw).toBeDefined();
  await press(withdraw!);
  await settle();
  expect(names()).not.toContain("Can't go");
  expect(load.rsvp).not.toHaveBeenCalled();
});

describe.each(['ios', 'android'] as const)('shared demo writes stay in the visit on %s', (os) => {
  it('speaks the Spanish RSVP choice and keeps it in the demo visit', async () => {
    setPlatform(os); app.sampleHat = 'member'; app.language = 'es';
    await open('events');
    expect(names()).toContain('Asistiré');
    await press(named('Asistiré'));
    await settle();
    expect(text()).toContain('Asistiré · Seleccionado');
    expect(load.rsvp).not.toHaveBeenCalled();
  });

  it.each<['en' | 'es', string]>([
    ['en', 'Nov 23, 2026, 9:15 PM PST'], ['es', '23 nov 2026, 9:15 p. m. PST'],
  ])('keeps the archived briefing on the same group clock as Home in %s', async (language, stamp) => {
    app.language = language;
    await open('chapter');
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(text()).toContain(stamp);
  });

  it('shows the campaign briefing controls in Spanish', async () => {
    setPlatform(os); app.sampleHat = 'member'; app.language = 'es';
    await open('chapter');
    expect(text()).toContain('Mi campaña');
    expect(text()).toContain('Lee los documentos de tu campaña y los comunicados para trabajadores.');
    expect(text()).toContain('Documentos ·');
    expect(text()).toContain('Comunicados ·');
    expect(names()).toContain('Marcar como leído');
  });

  // #11607: the server stamps a published notice's sender as "Union officers"
  // or "Chapter steward"; a sender a person wrote stays as written.
  it('names the app notice senders in the language on screen without another read', async () => {
    setPlatform(os); app.sampleHat = 'member';
    const briefing = chapter().broadcasts[0]!;
    load.chapter.mockResolvedValue({ ...chapter(), broadcasts: [
      { ...briefing, id: 'briefing-officers', sender: 'Union officers' },
      { ...briefing, id: 'briefing-steward', sender: 'Campaign committee' },
      { ...briefing, id: 'briefing-authored', sender: 'Campaign office' },
    ] });
    await open('chapter');
    expect(text()).toContain('Union officers');
    expect(text()).toContain('Campaign committee');

    app.language = 'es';
    await screen!.rerender(tree());
    await settle();
    expect(load.chapter).toHaveBeenCalledOnce();
    expect(text()).toContain('Dirigentes del sindicato');
    expect(text()).toContain('Comité de la campaña');
    expect(text()).not.toContain('Union officers');
    expect(text()).not.toContain('Campaign committee');
    expect(text()).toContain('Campaign office');
  });

  it.each([
    { language: 'en', label: 'Section', title: 'My section', loading: 'Loading section history', error: 'Section history or the read receipt could not be confirmed.',
      description: 'Read your section’s documents and worker briefings.', back: 'All section documents', linkedBack: 'All section sources',
      read: 'Read Campaign handbook', retry: 'Try again' },
    { language: 'es', label: 'Sección', title: 'Mi sección', loading: 'Cargando el historial de «sección»', error: 'No se pudo confirmar el historial de «sección» o el registro de lectura.',
      description: 'Lee los documentos de tu sección y los comunicados para trabajadores.', back: 'Todos los documentos de «sección»', linkedBack: 'Todas las fuentes de «sección»',
      read: 'Leer «Campaign handbook»', retry: 'Reintentar' },
  ] satisfies { language: 'en' | 'es'; [key: string]: string }[])('uses the organization term only in the campaign archive copy in $language', async ({ language, label, title, loading, error, description, back, linkedBack, read, retry }) => {
    setPlatform(os);
    app.sampleHat = 'member';
    app.language = language;
    const document = { id: 'handbook', title: 'Campaign handbook', summary: '', kind: 'contract', version: 1, updatedAt: '2026-11-20T15:00:00Z' };
    const history = { ...chapter(), documents: [document] };
    const view = (sourceID?: string) => h(VisitHost, null, h(LiveLivedInScreen, { key: sourceID ?? 'list', featureKey: 'chapter', chapterLabel: label, sourceID }));
    let failHistory!: (reason: Error) => void;
    const pending = new Promise<LivedInChapter>((_resolve, reject) => { failHistory = reject; });
    load.chapter.mockReturnValueOnce(pending).mockResolvedValue(history);
    load.chapterDocument.mockResolvedValue({ ...document, body: 'Campaign handbook body' });
    screen = await render(view());
    expect(text()).toContain(title);
    expect(text()).toContain(loading);
    expect(text()).toContain(description);
    await act(async () => failHistory(new Error('offline')));
    expect(text()).toContain(error);
    await press(named(retry));
    expect(text()).toContain('Campaign office');
    await press(named(read));
    expect(text()).toContain('Campaign handbook body');
    expect(names()).toContain(back);

    await screen.rerender(view('missing-document'));
    expect(names()).toContain(linkedBack);
  });

  it('keeps an RSVP in the demo visit and saves nothing', async () => {
    setPlatform(os); app.sampleHat = 'member';
    await open('events');
    expect(text()).toContain('Demo practice: your RSVP and check-in stay in this visit, and nothing is saved.');
    await press(named('Going'));
    await settle();
    expect(load.rsvp).not.toHaveBeenCalled();
    expect(names()).toContain('Going');
    expect(text()).toContain('Going · Selected');
    expect(load.announce).toHaveBeenCalledWith(KEPT);
    // Changing the answer keeps the latest one, still with no write.
    await press(named("Can't go"));
    await settle();
    expect(text()).toContain("Can't go · Selected");
    expect(text()).not.toContain('Going · Selected');
    await reopen();
    expect(text()).toContain("Can't go · Selected");
    expect(load.rsvp).not.toHaveBeenCalled();
  });

  it('checks in for practice in the demo visit and saves nothing', async () => {
    setPlatform(os); app.sampleHat = 'member';
    await open('events');
    expect(text()).toContain('Demo practice: any code works here.');
    await typeCode('ANYCODE');
    await press(named('Check in'));
    await settle();
    expect(load.checkIn).not.toHaveBeenCalled();
    expect(text()).toContain('Checked in');
    expect(names()).not.toContain('Check in');
    expect(text()).not.toContain('Demo practice: any code works here.');
    expect(load.announce).toHaveBeenCalledWith(KEPT);
  });

  it('shows the Meetings desk the stored card, not this visit\'s practice', async () => {
    setPlatform(os); app.sampleHat = 'steward';
    await open('events');
    await press(named('Going'));
    await settle();
    expect(text()).toContain('Going · Selected');
    feature = 'events-desk';
    await screen!.rerender(tree());
    await settle();
    expect(text()).toContain('No RSVP');
    expect(text()).not.toContain('going');
    expect(text()).not.toContain('Demo practice');
    expect(load.rsvp).not.toHaveBeenCalled();
  });

  it('starts the next demo visit from the stored meeting state', async () => {
    setPlatform(os); app.sampleHat = 'member';
    await open('events');
    await press(named('Going'));
    await settle();
    expect(text()).toContain('Going · Selected');
    app.sampleHat = 'steward';
    await screen!.rerender(tree());
    app.sampleHat = 'member';
    await screen!.rerender(tree());
    await settle();
    expect(text()).not.toContain('Going · Selected');
    expect(text()).toContain('No RSVP');
  });

  it('still saves an RSVP and a check-in for a worker outside the demo', async () => {
    setPlatform(os);
    load.rsvp.mockResolvedValue(undefined); load.checkIn.mockResolvedValue(undefined);
    await open('events');
    expect(text()).not.toContain('Demo practice');
    expect(text()).not.toContain('any code works');
    await press(named('Going'));
    await settle();
    expect(load.rsvp).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'event-1', 'going');
    await typeCode('REALCODE');
    await press(named('Check in'));
    await settle();
    expect(load.checkIn).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'event-1', 'REALCODE');
  });

  it('marks a briefing read in the demo visit and saves nothing', async () => {
    setPlatform(os); app.sampleHat = 'member';
    await open('chapter');
    expect(text()).toContain('Demo practice: marking a briefing read stays in this visit, and nothing is saved.');
    expect(text()).toContain('Unread');
    await press(named('Mark read'));
    await settle();
    expect(load.markRead).not.toHaveBeenCalled();
    expect(text()).toContain('Read');
    expect(text()).not.toContain('Unread');
    expect(names()).not.toContain('Mark read');
    expect(text()).toContain(KEPT);
    expect(load.announce).toHaveBeenCalledWith(KEPT);
    await reopen();
    expect(text()).not.toContain('Unread');
    expect(load.markRead).not.toHaveBeenCalled();
  });

  it('still saves a briefing read for a worker outside the demo', async () => {
    setPlatform(os);
    load.markRead.mockResolvedValue(undefined);
    await open('chapter');
    expect(text()).not.toContain('Demo practice');
    await press(named('Mark read'));
    await settle();
    expect(load.markRead).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'briefing-1');
  });

  it('ticks the last rights step in the demo visit and saves nothing', async () => {
    setPlatform(os); app.sampleHat = 'member';
    await open('rights');
    expect(text()).toContain('1 of 2 steps');
    await press(screen!.container.querySelector<HTMLElement>('[data-testid="rights-lesson-open-surprise-meeting"]')!);
    expect(screen!.container.querySelector('[data-testid="rights-lesson-back"]')).toBeTruthy();
    await press(named('Stay calm'));
    await settle();
    expect(load.progress).not.toHaveBeenCalled();
    expect(named('Done: Stay calm').getAttribute('aria-checked')).toBe('true');
    expect(text()).toContain(KEPT);
    expect(load.announce).toHaveBeenCalledWith(KEPT);
    await reopen();
    expect(text()).toContain('Done');
    expect(load.progress).not.toHaveBeenCalled();
  });

  it('still saves rights progress for a worker outside the demo', async () => {
    setPlatform(os);
    load.progress.mockResolvedValue(undefined);
    await open('rights');
    await press(screen!.container.querySelector<HTMLElement>('[data-testid="rights-lesson-open-surprise-meeting"]')!);
    await press(named('Stay calm'));
    await settle();
    expect(load.progress).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'surprise-meeting', [0, 1]);
  });

  it('says it is practice in Spanish', async () => {
    setPlatform(os); app.sampleHat = 'member'; app.language = 'es';
    await open('events');
    expect(text()).toContain('Práctica de demostración: tu confirmación de asistencia y tu registro se quedan en esta visita, y no se guarda nada.');
    expect(text()).toContain('Práctica de demostración: aquí sirve cualquier código.');
    await press(named('Asistiré'));
    await settle();
    expect(load.announce).toHaveBeenCalledWith('Solo práctica: se mantiene en esta visita de demostración y no se guardó nada.');
  });
});

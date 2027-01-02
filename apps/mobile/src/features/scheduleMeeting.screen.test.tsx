import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubPlainRequire } from '../testing/plainRequire';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { blurField, focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal } from '../testing/keyboardRevealStandIn';
import { defaultMeetingStart, stepMeetingDay } from '../lib/chapterMeeting';
import { nativeUiText, type NativeUiKey } from '../lib/nativeUiCopy';
import { liveRegionOf } from '../testing/liveRegion';

// BUG-UG-NATIVE-OFFICERS-CANNOT-INVITE-SCHEDULE-OR-DRAFT-ON-THE-PHONE-20261118
// (#9099, part 1 of 4): working as Chapter Administrator, an officer opens the
// Events desk, schedules a chapter meeting, and the
// saved row is in the desk's list. The stand-in backend answers
// create_member_event_model the way the RPC stores a row.

type EventRow = { id: string; chapterID?: string | null; title: string; summary: string; startsAt: string; endsAt: string | null; location: string; checkInOffered: boolean };

// #13874 area 13: the session scope's reads, left confirmed unless a test re-checks them.
const meetingReads = vi.hoisted(() => ({ value: undefined as undefined | { dashboard: boolean; memberships: boolean; staff: boolean } }));
const backend = vi.hoisted(() => ({
  events: [] as EventRow[],
  eventsRead: null as Promise<void> | null,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  refuse: null as null | { code: string; message: string },
  // R-9216 R1: the RPC commits, then its answer is lost on the way back.
  loseNextReply: false,
  // Ledger 714: the RPC commits, then a gateway answers with a body that only
  // copies the session writer's marker.
  markerAfterCommit: false,
  // Each draw of random bytes differs, as on a phone.
  draws: 0,
  roles: ['admin'] as string[],
  chapterID: 'chapter-fixture' as string | null,
  chapterTerm: undefined as string | undefined,
  language: 'en' as 'en' | 'es',
  zone: null as string | null,
  proof: null as Promise<'current'> | null,
  // Ledger 1776: the signed-in person, and a create that waits until released.
  person: 'member-a',
  createGate: null as Promise<void> | null,
}));

function rpc(name: string, args: Record<string, unknown> = {}) {
  backend.calls.push({ name, args });
  if (name === 'get_group_time_zones') return {
    data: { released: true, organization: { timeZone: 'America/New_York' }, chapters: [{ chapterId: backend.chapterID, timeZone: backend.zone }] },
    error: null,
  };
  if (name === 'create_member_event_model') {
    if (backend.refuse) return { data: null, error: backend.refuse };
    // create_member_event_model refuses an id that already exists.
    if (backend.events.some((event) => event.id === args.p_id)) return { data: null, error: { code: '22023', message: 'event id already exists' } };
    backend.events.push({
      id: String(args.p_id), title: String(args.p_title), summary: String(args.p_summary),
      startsAt: String(args.p_starts_at), endsAt: args.p_ends_at == null ? null : String(args.p_ends_at),
      location: String(args.p_location), checkInOffered: args.p_check_in_code != null,
    });
    if (backend.loseNextReply) { backend.loseNextReply = false; throw new TypeError('Network request failed'); }
    if (backend.markerAfterCommit) { backend.markerAfterCommit = false; return { data: null, error: { message: 'Bad gateway', details: 'writer_session_changed' } }; }
    return { data: { id: args.p_id }, error: null };
  }
  return { data: null, error: { code: 'PGRST202', message: `unexpected ${name}` } };
}

// The survey card and unit editors import the shared draft hook, whose attempt keys come from expo-crypto (#9240 pull request D).
// LiveLivedInScreens' task cards open the shared BottomSheet (#13178), whose
// safe-area and gesture imports need the native runtime; it is proven in
// bottomSheet.screen.test.tsx.
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
// #13175: the staff survey results reached through LiveLivedInScreens draw a Pareto chart with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ui', async () => (await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) }));
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: () => {} }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    session: backend.zone ? { user: { id: backend.person }, access_token: 'fixture-token' } : null,
    mode: 'authenticated', organizationID: null, chapterMemberships: [], sessionRestricted: false,
    captureAuthenticatedSessionGuard: () => () => true, authorizedRoles: backend.roles, chapterRoles: backend.roles, organizationRoles: [],
    dashboard: { member: { chapterID: backend.chapterID, language: backend.language } }, memberLanguage: backend.language,
    sampleHat: null, liveSampleBackend: false, resumeDraftReads: meetingReads.value,
  }),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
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
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn() } }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => ({ ...stubSessionWriter(() => ({ rpc: async (name: string, args?: Record<string, unknown>) => {
    if (name === 'create_member_event_model' && backend.createGate) await backend.createGate;
    return rpc(name, args);
  } }), session?.user?.id ?? 'member-a'), check: async () => backend.proof ? await backend.proof : 'current' }),
  getSupabaseClient: () => ({ rpc: async (name: string, args?: Record<string, unknown>) => rpc(name, args) }),
  loadMobileMemberReportCard: vi.fn(),
}));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/memberSwitches', async (original) => ({
  ...(await original() as typeof import('../services/memberSwitches')),
  useMemberChapterLabel: (active: boolean) => active ? backend.chapterTerm : undefined,
  useMemberNavigationLabels: (options: { chapter?: boolean }) => options.chapter ? { chapterTerm: backend.chapterTerm } : {},
}));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(), isCalendarExportAvailable: () => false }));
// The Mobile CI job installs only apps/mobile; this report-card helper reaches
// root web modules. It is not on the Events desk's path.
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
// The desk reads member_events, which holds what the RPC stored.
vi.mock('../services/livedIn', () => ({
  loadMobileEventsHistory: async () => {
    if (backend.eventsRead) await backend.eventsRead;
    return backend.events.map((event) => ({
      ...event, chapterID: event.chapterID === undefined ? 'chapter-fixture' : event.chapterID, eventKind: 'meeting', eventDate: null, cancelled: false, cancellationReason: null,
      rsvp: null, checkedInAt: null, rsvpOpen: true,
    }));
  },
}));

import { LiveLivedInScreen } from './LiveLivedInScreens';
import { ScheduleMeetingCard } from './ScheduleMeetingCard';

// The card loads expo-crypto with a plain require when a meeting is saved.
afterAll(stubPlainRequire({
  '../lib/config': { mobileConfig: { supabaseUrl: '' } },
  'expo-crypto': { getRandomBytes: (count: number) => { const draw = backend.draws; backend.draws += 1; return Uint8Array.from({ length: count }, (_, index) => (index + 1 + draw * 16) % 256); } },
}));

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

// A place keeps its words together with no-break spaces (#12874); read them as spaces.
const text = (view: Rendered) => (view.container.textContent ?? '').replace(/\u00a0/gu, ' ');
const creates = () => backend.calls.filter((call) => call.name === 'create_member_event_model');

let view: Rendered | null = null;

async function openDesk(): Promise<Rendered> {
  view = await render(h(LiveLivedInScreen, { featureKey: 'events-desk' }));
  await settle();
  return view;
}

async function fill(screen: Rendered, fields: { title?: string; location?: string; summary?: string }) {
  if (fields.title !== undefined) await type(getExposed(screen.container, 'Meeting title'), fields.title);
  if (fields.location !== undefined) await type(getExposed(screen.container, 'Location, room, or meeting link'), fields.location);
  if (fields.summary !== undefined) await type(getExposed(screen.container, 'What the meeting is about'), fields.summary);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-18T16:00:00Z'));
  backend.events = [];
  backend.eventsRead = null;
  backend.calls = [];
  backend.zone = null;
  backend.refuse = null;
  backend.loseNextReply = false;
  backend.markerAfterCommit = false;
  backend.draws = 0;
  backend.roles = ['admin'];
  backend.chapterID = 'chapter-fixture';
  backend.chapterTerm = undefined;
  backend.language = 'en';
  backend.proof = null;
  backend.person = 'member-a';
  backend.createGate = null;
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  vi.useRealTimers();
  setPlatform('ios');
});

describe.each<'ios' | 'android'>(['ios', 'android'])('meeting scheduling with the keyboard open on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps Schedule meeting reachable from every text field in %s', async (language) => {
    setPlatform(platform);
    backend.language = language;
    const t = nativeUiText(language);
    const { container } = await openDesk();
    await press(getExposed(container, t('Schedule a meeting')));
    const scheduleLabel = t('Schedule meeting');

    const showDock = async (label: NativeUiKey) => {
      const field = getExposed(container, t(label));
      resetKeyboardReveal();
      await focusField(field);
      expect(lastRevealedBlock().contains(getExposed(container, scheduleLabel))).toBe(true);
      await liftLeavesCovered();
      const dock = keyboardActionDock(container);
      expect(dock).not.toBeNull();
      expect(exposedNames(container).filter((name) => name === scheduleLabel)).toEqual([scheduleLabel]);
      return { field, dock: dock! };
    };

    const fieldLabels: readonly NativeUiKey[] = ['Meeting title', 'Monthly dates (including the first)', 'Location, room, or meeting link'];
    for (const label of fieldLabels) {
      await blurField((await showDock(label)).field);
      expect(keyboardActionDock(container)).toBeNull();
    }
    await press(getExposed(container, t('Weekly')));
    await blurField((await showDock('Repeat every (weeks)')).field);
    await press(getExposed(container, t('On a last date')));
    await blurField((await showDock('Last date (YYYY-MM-DD)')).field);

    const { field, dock } = await showDock('What the meeting is about');
    await type(field, 'Shift updates');
    await press(getExposed(dock, scheduleLabel));
    expect(dock.textContent).toContain(t('Give the meeting a title of 3 to 120 characters.'));
    expect(creates()).toHaveLength(0);
    expect(field).toHaveProperty('value', 'Shift updates');
  });
});

it.each<{
  platform: 'ios' | 'android';
  language: 'en' | 'es';
  open: string;
  fields: [string, number, number][];
}>([
  { platform: 'ios', language: 'en', open: 'Schedule a meeting', fields: [
    ['Meeting title', 120, 96], ['Location, room, or meeting link', 120, 96], ['What the meeting is about', 500, 400],
  ] },
  { platform: 'android', language: 'es', open: 'Programar una reunión', fields: [
    ['Título de la reunión', 120, 96], ['Lugar, sala o enlace de la reunión', 120, 96], ['De qué trata la reunión', 500, 400],
  ] },
])('explains the meeting text limits before typing in $language', async ({ platform, language, open, fields }) => {
  setPlatform(platform);
  backend.language = language;
  const screen = await openDesk();
  await press(getExposed(screen.container, open));
  for (const [label, max, threshold] of fields) {
    const field = getExposed(screen.container, label);
    const hint = language === 'es' ? `Hasta ${max} caracteres. Si pegas más, se recorta lo que sobra.`
      : `Up to ${max} characters. Pasted text beyond the limit is cut.`;
    const near = language === 'es' ? `${threshold} de ${max} caracteres` : `${threshold} of ${max} characters`;
    const full = language === 'es' ? `Llegó al límite de ${max} caracteres.` : `Limit reached: ${max} characters.`;
    expect(field.getAttribute('aria-description')).toBe(hint);
    expect(text(screen)).toContain(hint);
    expect(field.getAttribute('maxlength')).toBe(String(max));
    expect(text(screen)).not.toContain(near);
    await type(field, 'a'.repeat(threshold));
    expect(text(screen)).toContain(near);
    await type(field, 'a'.repeat(max));
    expect(getExposed(screen.container, full).getAttribute('role')).toBe('alert');
    await type(field, '');
  }
});

describe('upcoming meetings for the open campaign', () => {
  type TimingCase = { endsAt: string | null; language: 'en' | 'es'; status: string; recentlyEnded: boolean };
  const timingCases = [
    { endsAt: '2026-11-26T01:00:00Z', en: 'Under way', es: 'En curso' },
    { endsAt: '2026-11-25T23:30:00Z', en: 'Ended', es: 'Finalizado', recentlyEnded: true },
    { endsAt: null, en: 'Started', es: 'Iniciado' },
  ].flatMap(({ endsAt, en, es, recentlyEnded }): TimingCase[] => [
    { endsAt, language: 'en', status: en, recentlyEnded: recentlyEnded === true },
    { endsAt, language: 'es', status: es, recentlyEnded: recentlyEnded === true },
  ]);

  it.each(timingCases)('groups a meeting with status $status by its end time ($language)', async ({ endsAt, language, status, recentlyEnded }) => {
    vi.setSystemTime(new Date('2026-11-26T00:29:00Z'));
    backend.language = language;
    backend.roles = ['steward'];
    backend.events = [{
      id: 'briefing', title: 'Relief coverage briefing', startsAt: '2026-11-25T22:30:00Z', endsAt,
      summary: '', location: 'Meeting hall', checkInOffered: false,
    }];
    const screen = await openDesk();
    expect(text(screen)).toContain(`${language === 'es' ? 'Próximas reuniones' : 'Upcoming'} · ${recentlyEnded ? 0 : 1}`);
    if (recentlyEnded) {
      expect(text(screen)).toContain(language === 'es' ? 'Reuniones recién terminadas · 1' : 'Recently ended meetings · 1');
    }
    expect(text(screen)).toContain(`· ${status} · Meeting hall`);
  });

  it.each<{ featureKey: 'events' | 'events-desk'; label: string; chapterID: string }>([
    { featureKey: 'events', label: 'Check-in code for', chapterID: 'other-chapter' },
    { featureKey: 'events-desk', label: 'Worker check-in code for', chapterID: 'chapter-fixture' },
  ])('keeps the focused $featureKey input until the worker leaves it', async ({ featureKey, label, chapterID }) => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-11-26T00:29:00Z'));
    backend.roles = ['steward'];
    const meeting = {
      id: 'briefing', title: 'Relief coverage briefing', chapterID,
      startsAt: '2026-11-25T22:30:00Z', endsAt: '2026-11-26T00:30:00Z',
      summary: '', location: 'Meeting hall', checkInOffered: true,
    };
    backend.events = [meeting, { ...meeting, id: 'other', title: 'Another meeting', chapterID: 'chapter-fixture', checkInOffered: false }];
    view = await render(h(LiveLivedInScreen, { featureKey }));
    const screen = view;
    const field = () => getExposed(screen.container, `${label} ${meeting.title}`) as HTMLInputElement;
    const initialInput = field();
    expect(text(screen)).toContain('Upcoming · 2');
    await act(async () => { initialInput.focus(); });
    await type(initialInput, 'SG-CHAP');

    await act(async () => { vi.advanceTimersByTime(60_000); });

    expect(document.activeElement).toBe(initialInput);
    expect(field()).toBe(initialInput);
    expect(initialInput.value).toBe('SG-CHAP');
    expect(text(screen)).toContain('Upcoming · 1');
    expect(text(screen)).toContain('Recently ended meetings · 1');
    await type(initialInput, 'SG-CHAPTER');

    await act(async () => { initialInput.blur(); });

    expect(text(screen)).toContain('Upcoming · 0');
    expect(text(screen)).toContain('Recently ended meetings · 2');
    expect(field()).toBe(initialInput);
    expect(field().value).toBe('SG-CHAPTER');
    await act(async () => { field().focus(); });
    expect(text(screen)).toContain('Upcoming · 0');
  });

  function seedCalendar() {
    const scheduled = (title: string, chapterID: string | null, day: string): EventRow => ({
      id: title,
      title,
      chapterID,
      startsAt: `2026-11-${day}T17:00:00Z`,
      endsAt: null,
      summary: '',
      location: 'Meeting hall',
      checkInOffered: false,
    });
    backend.events = [
      scheduled('Next Eastgate briefing', 'other-chapter', '19'),
      scheduled('Alder Falls training', 'chapter-fixture', '25'),
      scheduled('Open organization meeting', null, '21'),
      scheduled('Alder Falls campaign briefing', 'chapter-fixture', '23'),
      scheduled('Past Alder Falls meeting', 'chapter-fixture', '14'),
      scheduled('Recent Eastgate meeting', 'other-chapter', '16'),
    ];
  }

  async function readHeadings(featureKey: 'events' | 'events-desk') {
    view = await render(h(LiveLivedInScreen, { featureKey }));
    await settle();
    return [...view.container.querySelectorAll('[role="heading"]')].map((node) => node.textContent);
  }

  it.each<{ feature: 'events' | 'events-desk'; language: 'en' | 'es'; chapterLabel: string; otherLabel: string }>([
    { feature: 'events', language: 'en', chapterLabel: 'Meetings in this branch', otherLabel: 'Other meetings' },
    { feature: 'events-desk', language: 'es', chapterLabel: 'Reuniones de esta campaña', otherLabel: 'Otras reuniones' },
  ])('labels both upcoming groups in $feature ($language)', async ({ feature, language, chapterLabel, otherLabel }) => {
    backend.roles = feature === 'events-desk' ? ['steward'] : [];
    backend.language = language;
    backend.chapterTerm = 'Branch';
    seedCalendar();

    const headings = await readHeadings(feature);
    const upcoming = language === 'es' ? 'Próximas reuniones · 4' : 'Upcoming · 4';
    const past = language === 'es' ? 'Reuniones pasadas · 2' : 'Past · 2';
    expect(headings.slice(headings.indexOf(upcoming))).toEqual([
      upcoming, chapterLabel, 'Alder Falls campaign briefing', 'Alder Falls training',
      otherLabel, 'Next Eastgate briefing', 'Open organization meeting',
      past, 'Recent Eastgate meeting', 'Past Alder Falls meeting',
    ]);
  });

  it.each<['en' | 'es', string, string, string]>([
    // #12824 (android-advisor-036): the desk's loading line names the calendar, not the viewer's own attendance.
    ['en', 'Schedule branch meetings and see every meeting on the branch calendar.', 'Reading the branch calendar.', 'Published branch meetings will appear here.'],
    ['es', 'Programa reuniones de la campaña y consulta todas las reuniones de su calendario.', 'Consultando el calendario de la campaña.', 'Aquí aparecerán las reuniones publicadas de la campaña.'],
  ])('shows loading and empty calendar guidance in %s', async (language, intro, loading, empty) => {
    backend.roles = ['steward'];
    backend.language = language;
    backend.chapterTerm = 'Branch';
    let complete!: () => void;
    backend.eventsRead = new Promise<void>((resolve) => { complete = resolve; });
    const screen = await openDesk();
    expect(text(screen)).toContain(intro);
    expect(text(screen)).toContain(loading);
    expect(text(screen)).not.toContain(empty);
    expect(text(screen)).not.toContain(language === 'es' ? 'historial de asistencia' : 'attendance history');
    expect(text(screen)).toContain(language === 'es'
      ? 'Las reuniones que programes aquí aparecen en Reuniones, donde los trabajadores de tu campaña pueden confirmar su asistencia.'
      : 'Meetings you schedule here show in Meetings, where workers of your branch can RSVP.');
    await act(async () => { complete(); });
    expect(text(screen)).toContain(empty);
    expect(text(screen)).not.toContain(loading);
  });

  it.each<'chapter' | 'other'>(['chapter', 'other'])('omits group labels when only %s meetings are upcoming', async (group) => {
    backend.roles = [];
    seedCalendar();
    backend.events = backend.events.filter((event) => (event.chapterID === backend.chapterID) === (group === 'chapter'));

    const headings = await readHeadings('events');
    const upcoming = group === 'chapter'
      ? ['Alder Falls campaign briefing', 'Alder Falls training']
      : ['Next Eastgate briefing', 'Open organization meeting'];
    expect(headings.slice(headings.indexOf('Upcoming · 2'), headings.indexOf('Past · 1'))).toEqual(['Upcoming · 2', ...upcoming]);
  });

  it('keeps chronological order without an open campaign', async () => {
    backend.chapterID = null;
    backend.roles = [];
    seedCalendar();

    const headings = await readHeadings('events');
    expect(headings.slice(headings.indexOf('Upcoming · 4'), headings.indexOf('Past · 2'))).toEqual([
      'Upcoming · 4', 'Next Eastgate briefing', 'Open organization meeting', 'Alder Falls campaign briefing', 'Alder Falls training',
    ]);
  });
});

describe.each(['ios', 'android'] as const)('scheduling a campaign meeting from the Meetings desk on %s', (os) => {
  it.each<'replace' | 'unmount'>(['replace', 'unmount'])('drops a late proof after the meeting owner lifetime ends (%s)', async (retirement) => {
    setPlatform(os);
    const onScheduled = vi.fn();
    view = await render(h(ScheduleMeetingCard, { onScheduled, resumeItemID: 'event-a' }));
    const screen = view;
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Meeting A', location: 'Hall A', summary: 'Agenda A' });
    let release!: (value: 'current') => void;
    let releaseReplacement: ((value: 'current') => void) | undefined;
    backend.proof = new Promise<'current'>((resolve) => { release = resolve; });
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(creates()).toHaveLength(1);
    if (retirement === 'replace') {
      await screen.rerender(h(ScheduleMeetingCard, { onScheduled, resumeItemID: 'event-b' }));
      await press(getExposed(screen.container, 'Schedule a meeting'));
      expect(creates()).toHaveLength(1);
      expect(exposedNames(screen.container)).not.toContain('Meeting title');
    } else { await screen.unmount(); view = null; }
    await act(async () => { release('current'); });
    await settle();
    expect(onScheduled).not.toHaveBeenCalled();
    if (retirement === 'replace') {
      await press(getExposed(screen.container, 'Schedule a meeting'));
      await fill(screen, { title: 'Meeting B', location: 'Hall B', summary: 'Agenda B' });
      backend.proof = new Promise<'current'>(resolve => { releaseReplacement = resolve; });
      if (exposedNames(screen.container).includes('Schedule meeting')) await press(getExposed(screen.container, 'Schedule meeting'));
      expect(creates()).toHaveLength(2);
      await act(async () => { releaseReplacement?.('current'); });
      await settle();
      expect(onScheduled).toHaveBeenCalledOnce();
      expect(text(screen)).not.toContain('Meeting A');
    }
  });
  it('saves the meeting as Campaign Administrator and shows the saved row in the desk list', async () => {
    setPlatform(os);
    const screen = await openDesk();
    expect(text(screen)).toContain('No meetings');

    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Contract campaign kickoff', location: 'Union hall, Room 2', summary: 'Plan the first steps of the campaign.' });
    const laterDay = exposedNames(screen.container).find((name) => name.startsWith('Later day: '));
    expect(laterDay).toBeDefined();
    await press(getExposed(screen.container, laterDay!));
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();

    const start = stepMeetingDay(defaultMeetingStart(new Date()), 1);
    expect(creates().map((call) => call.args)).toEqual([{
      p_id: expect.stringMatching(/^meeting-\d{8}-0102030405060708$/),
      p_title: 'Contract campaign kickoff',
      p_starts_at: start.toISOString(),
      p_location: 'Union hall, Room 2',
      p_summary: 'Plan the first steps of the campaign.',
      p_check_in_code: 'SG-TUVWXY',
      p_is_public: false,
      p_is_public_across_agencies: false,
      p_kind: 'meeting',
      p_event_date: null,
      p_ends_at: new Date(start.getTime() + 60 * 60_000).toISOString(),
      p_occurrences: 1,
      p_timezone: 'America/New_York',
    }]);
    expect(backend.events).toHaveLength(1);
    expect(text(screen)).toContain('Meeting scheduled. It is in the list below. Check-in code: SG-TUVWXY');
    expect(text(screen)).not.toContain('For later dates');
    expect(text(screen)).toContain('Upcoming · 1');
    expect(text(screen)).toContain('Contract campaign kickoff');
    expect(text(screen)).not.toContain('No meetings');
  });

  it('names a missing title and sends nothing', async () => {
    setPlatform(os);
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { location: 'Union hall', summary: 'Agenda to follow.' });
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(text(screen)).toContain('Give the meeting a title of 3 to 120 characters.');
    expect(creates()).toHaveLength(0);
  });

  it('schedules a monthly campaign series after correcting the number of dates', async () => {
    setPlatform(os);
    backend.roles = ['steward'];
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    const count = getExposed(screen.container, 'Monthly dates (including the first)') as HTMLInputElement;
    expect(count.value).toBe('1');
    expect(text(screen)).toContain('Meetings repeat on the same date each month');
    await fill(screen, { title: 'Campaign strategy meeting', location: 'Room 2', summary: 'Plan next steps.' });

    await type(count, '53');
    await press(getExposed(screen.container, 'Schedule meeting'));
    expect(creates()).toHaveLength(0);
    expect(text(screen)).toContain('Enter a whole number from 1 to 52.');
    expect(count.value).toBe('53');

    await type(count, '3');
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(creates().map((call) => call.args)).toEqual([expect.objectContaining({
      p_occurrences: 3,
      p_starts_at: '2026-11-19T23:00:00.000Z',
      p_timezone: 'America/New_York',
      p_is_public: false,
    })]);
    expect(text(screen)).toContain('3 meetings scheduled. First meeting check-in code: SG-TUVWXY');
    expect(text(screen)).toContain('For later dates, open Meeting tools for that meeting on the website to find its check-in code.');
  });

  it('previews the actual monthly dates and updates them when the first day changes', async () => {
    setPlatform(os);
    vi.setSystemTime(new Date('2027-01-30T16:00:00Z'));
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    const count = getExposed(screen.container, 'Monthly dates (including the first)');
    expect(text(screen)).not.toContain('The series dates');

    await type(count, '3');
    expect(text(screen)).toContain('The series dates in America/New_York are Sunday, Jan 31, 2027 · Sunday, Feb 28, 2027 · Wednesday, Mar 31, 2027.');

    // The Day row wraps on a narrow card with its month and day together.
    expect(screen.container.textContent).toContain('Sunday, January\u00a031');
    await press(getExposed(screen.container, 'Later day: Sunday, January 31 6:00 PM EST'));
    expect(text(screen)).toContain('Monday, Feb 1, 2027 · Monday, Mar 1, 2027 · Thursday, Apr 1, 2027');
    expect(text(screen)).not.toContain('Wednesday, Mar 31, 2027');

    for (const invalid of ['3e0', '53']) {
      await type(count, invalid);
      expect(text(screen)).not.toContain('The series dates');
    }
    expect(creates()).toHaveLength(0);
  });

  it('previews and schedules every other Sunday across spring daylight saving', async () => {
    setPlatform(os);
    vi.setSystemTime(new Date('2027-03-06T16:00:00Z'));
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Campaign strategy meeting', location: 'Room 2', summary: 'Plan next steps.' });
    await press(getExposed(screen.container, 'Weekly'));
    await type(getExposed(screen.container, 'Dates (including the first)'), '2');
    const weeks = getExposed(screen.container, 'Repeat every (weeks)');
    await type(weeks, '0');
    await press(getExposed(screen.container, 'Schedule meeting'));
    expect(creates()).toHaveLength(0);
    expect(text(screen)).toContain('Enter a whole number from 1 to 52 weeks.');

    await type(weeks, '2');
    expect(text(screen)).toContain('Sunday, Mar 21, 2027, 6:00 PM');
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(creates().map((call) => call.args)).toEqual([expect.objectContaining({
      p_occurrences: 2, p_repeat_frequency: 'weekly', p_repeat_interval: 2,
      p_starts_at: '2027-03-07T23:00:00.000Z', p_timezone: 'America/New_York',
    })]);
  });

  it('explains the monthly limit, previews the dates and shows the receipt in Spanish', async () => {
    setPlatform(os);
    backend.language = 'es';
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Programar una reunión'));
    const field = getExposed(screen.container, 'Fechas mensuales (incluida la primera)');
    expect(field.getAttribute('aria-description')).toContain('De 1 a 52 fechas.');
    expect(text(screen)).toContain('o el último día si el mes es más corto.');
    await type(field, '2');
    expect(text(screen)).toContain('Las fechas de la serie en America/New_York son: jueves, 19 de nov de 2026 · sábado, 19 de dic de 2026.');
    await type(getExposed(screen.container, 'Título de la reunión'), 'Reunión de la campaña');
    await type(getExposed(screen.container, 'Lugar, sala o enlace de la reunión'), 'Sala 2');
    await type(getExposed(screen.container, 'De qué trata la reunión'), 'Planificar los próximos pasos.');
    await press(getExposed(screen.container, 'Programar reunión'));
    await settle();
    expect(text(screen)).toContain('2 reuniones programadas. Código de asistencia de la primera reunión: SG-TUVWXY');
    expect(text(screen)).toContain('Para las fechas siguientes, abre Herramientas de la reunión en la reunión correspondiente en el sitio web para ver su código de asistencia.');
  });

  it('labels the weekly rule and its preview in Spanish', async () => {
    setPlatform(os);
    backend.language = 'es';
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Programar una reunión'));
    await press(getExposed(screen.container, 'Semanal'));
    const weeks = getExposed(screen.container, 'Repetir cada (semanas)');
    expect(weeks.getAttribute('aria-description')).toBe('Ingresa un número entero de 1 a 52 semanas.');
    await type(weeks, '2');
    await type(getExposed(screen.container, 'Fechas (incluida la primera)'), '2');
    expect(text(screen)).toContain('jueves, 3 de dic de 2026, 6:00 p. m.');
  });

  it('schedules the second Tuesday in the campaign zone through a local last date', async () => {
    setPlatform(os);
    vi.setSystemTime(new Date('2026-10-12T16:00:00Z'));
    backend.zone = 'America/Chicago';
    const screen = await openDesk();
    await settle();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Campaign strategy meeting', location: 'Room 2', summary: 'Plan next steps.' });
    await press(getExposed(screen.container, 'Monthly by weekday'));
    await press(getExposed(screen.container, 'On a last date'));
    const through = getExposed(screen.container, 'Last date (YYYY-MM-DD)');
    await type(through, '2026-10-12');
    await press(getExposed(screen.container, 'Schedule meeting'));
    expect(text(screen)).toContain('Choose a last date on or after the first meeting.');
    expect(creates()).toHaveLength(0);
    await type(through, '2026-12-08');
    expect(text(screen)).toContain('Tuesday, Nov 10, 2026, 6:00 PM · Tuesday, Dec 8, 2026, 6:00 PM');
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(creates()).toHaveLength(1);
    expect(creates()[0]?.args).toMatchObject({
      p_occurrences: null, p_repeat_frequency: 'monthly_nth_weekday', p_repeat_through: '2026-12-08',
      p_starts_at: '2026-10-13T23:00:00.000Z', p_timezone: 'America/Chicago',
    });
    expect(text(screen)).toContain('3 meetings scheduled.');
  });

  it('says plainly when the role cannot schedule, and keeps the form', async () => {
    setPlatform(os);
    backend.refuse = { code: '42501', message: 'staff role required' };
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Committee training', location: 'Room 2', summary: 'Bring questions.' });
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(text(screen)).toContain('Your role cannot schedule meetings for this campaign.');
    expect(exposedNames(screen.container)).toContain('Schedule meeting');
    expect(backend.events).toHaveLength(0);
  });

  // #16388: practice in the shared demo is no lost access, so the form is not emptied or locked.
  it('keeps a demo visitor\'s meeting in the form when it was practice', async () => {
    setPlatform(os);
    backend.refuse = Object.assign({ code: '42501', message: 'Practice only' }, { hint: 'shared-demo-practice-only' });
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Committee training', location: 'Room 2', summary: 'Bring questions.' });
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(text(screen)).toContain('Practice only. The demo did not keep this.');
    expect(text(screen)).not.toContain('We could not confirm the meeting was saved.');
    const values = [...screen.container.querySelectorAll('input, textarea')].map((field) => (field as HTMLInputElement).value);
    expect(values).toEqual(expect.arrayContaining(['Committee training', 'Room 2', 'Bring questions.']));
    expect(backend.events).toHaveLength(0);
  });

  it('keeps a summary typed with Enter or pasted with control characters as one paragraph, and sends it', async () => {
    setPlatform(os);
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Bargaining update', location: 'Union hall' });
    // Enter in the box, then a paste carrying a tab, a bell and a line break.
    await type(getExposed(screen.container, 'What the meeting is about'), 'First topic\nSecond topic');
    expect((getExposed(screen.container, 'What the meeting is about') as HTMLInputElement).value).toBe('First topic Second topic');
    await type(getExposed(screen.container, 'What the meeting is about'), 'First topic\t\u0007Second topic\r\nThird');
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(text(screen)).not.toContain('Add what the meeting is about, up to 500 characters.');
    expect(creates().map((call) => call.args.p_summary)).toEqual(['First topic Second topic Third']);
  });

  it('names a missing campaign apart from a role refusal', async () => {
    setPlatform(os);
    backend.refuse = { code: '42501', message: 'staff chapter required' };
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Committee training', location: 'Room 2', summary: 'Bring questions.' });
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(text(screen)).toContain('This account is not in a campaign, so it cannot schedule a campaign meeting.');
    expect(text(screen)).not.toContain('Your role cannot schedule meetings for this campaign.');
  });

  it('does not create a second meeting when a saved meeting loses its answer and the officer retries', async () => {
    setPlatform(os);
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Campaign strategy meeting', location: 'Room 2', summary: 'Plan next steps.' });
    backend.loseNextReply = true;
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(text(screen)).toContain('We could not confirm the meeting was saved. Try again with the same details, or cancel and check the list.');
    expect(backend.events).toHaveLength(1);
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    // The retry reuses the same event id and check-in code; the RPC refuses
    // the id as existing, which the phone reads as saved.
    const ids = creates().map((call) => call.args.p_id);
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
    expect(creates()[1]?.args.p_check_in_code).toBe(creates()[0]?.args.p_check_in_code);
    expect(backend.events).toHaveLength(1);
    expect(text(screen)).toContain('Meeting scheduled. It is in the list below.');
    expect(text(screen)).toContain('Campaign strategy meeting');
  });

  it('keeps a saved meeting unconfirmed when its answer only copies the writer marker, so a retry reads it as saved (ledger 714)', async () => {
    setPlatform(os);
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Campaign strategy meeting', location: 'Room 2', summary: 'Plan next steps.' });
    backend.markerAfterCommit = true;
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(backend.events).toHaveLength(1);
    expect(text(screen)).toContain('We could not confirm the meeting was saved. Try again with the same details, or cancel and check the list.');
    expect(text(screen)).not.toContain('The meeting could not be scheduled. Try again.');
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(creates()[1]?.args.p_id).toBe(creates()[0]?.args.p_id);
    expect(backend.events).toHaveLength(1);
    expect(text(screen)).toContain('Meeting scheduled. It is in the list below.');
  });

  it('keeps the draft and its identity through a failure before saving, then saves once', async () => {
    setPlatform(os);
    backend.refuse = { code: '', message: 'Failed to fetch' };
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Campaign strategy meeting', location: 'Room 2', summary: 'Plan next steps.' });
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(backend.events).toHaveLength(0);
    expect(text(screen)).toContain('We could not confirm the meeting was saved. Try again with the same details, or cancel and check the list.');
    expect((getExposed(screen.container, 'Meeting title') as HTMLInputElement).value).toBe('Campaign strategy meeting');
    backend.refuse = null;
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(backend.events).toHaveLength(1);
    const ids = creates().map((call) => call.args.p_id);
    expect(ids[1]).toBe(ids[0]);
  });

  // R-9216b R2: an edit made after the lost answer could be dropped while the
  // phone said "Meeting scheduled". The draft is now locked until the officer
  // tries again with the same details or cancels.
  it('locks the draft after a lost answer, so a retry saves exactly the content that was sent', async () => {
    setPlatform(os);
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Campaign strategy meeting', location: 'Room 2', summary: 'Plan next steps.' });
    await type(getExposed(screen.container, 'Monthly dates (including the first)'), '3');
    backend.loseNextReply = true;
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(text(screen)).toContain('We could not confirm the meeting was saved. Try again with the same details, or cancel and check the list.');
    // Every field and control of the draft refuses a change.
    for (const label of ['Meeting title', 'Location, room, or meeting link', 'What the meeting is about', 'Monthly dates (including the first)']) {
      expect((getExposed(screen.container, label) as HTMLInputElement).disabled).toBe(true);
    }
    await fill(screen, { title: 'Renamed meeting', location: 'Room 9', summary: 'Different agenda.' });
    const laterDay = exposedNames(screen.container).find((name) => name.startsWith('Later day: '));
    await press(getExposed(screen.container, laterDay!));
    // The locked switch is announced as unavailable until a retry or Cancel.
    await press(getExposed(screen.container, 'Workers check in with a code, Try again or cancel'));
    expect((getExposed(screen.container, 'Meeting title') as HTMLInputElement).value).toBe('Campaign strategy meeting');
    expect((getExposed(screen.container, 'Location, room, or meeting link') as HTMLInputElement).value).toBe('Room 2');
    // Cancel and Schedule meeting stay open.
    expect(getExposed(screen.container, 'Cancel').getAttribute('aria-disabled')).not.toBe('true');
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    const [first, retry] = creates().map((call) => call.args);
    expect(first?.p_occurrences).toBe(3);
    expect(retry).toEqual(first);
    expect(backend.events).toHaveLength(1);
    expect(backend.events[0]).toMatchObject({ title: 'Campaign strategy meeting', location: 'Room 2', summary: 'Plan next steps.' });
    expect(text(screen)).toContain('3 meetings scheduled.');
  });

  it('unlocks a fresh draft after Cancel', async () => {
    setPlatform(os);
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Campaign strategy meeting', location: 'Room 2', summary: 'Plan next steps.' });
    backend.loseNextReply = true;
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    await press(getExposed(screen.container, 'Cancel'));
    await press(getExposed(screen.container, 'Schedule a meeting'));
    expect((getExposed(screen.container, 'Meeting title') as HTMLInputElement).disabled).toBe(false);
    await fill(screen, { title: 'Another meeting', location: 'Room 3', summary: 'Agenda.' });
    expect((getExposed(screen.container, 'Meeting title') as HTMLInputElement).value).toBe('Another meeting');
  });

  it('starts a new identity for the next meeting after one is saved', async () => {
    setPlatform(os);
    const screen = await openDesk();
    for (const title of ['First meeting', 'Second meeting']) {
      await press(getExposed(screen.container, 'Schedule a meeting'));
      await fill(screen, { title, location: 'Room 2', summary: 'Agenda.' });
      await press(getExposed(screen.container, 'Schedule meeting'));
      await settle();
    }
    expect(backend.events.map((event) => event.title)).toEqual(['First meeting', 'Second meeting']);
    expect(new Set(backend.events.map((event) => event.id)).size).toBe(2);
  });

  it('keeps simultaneous Schedule presses to one call', async () => {
    setPlatform(os);
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Campaign strategy meeting', location: 'Room 2', summary: 'Plan next steps.' });
    const submit = getExposed(screen.container, 'Schedule meeting');
    await act(async () => { submit.click(); submit.click(); });
    await settle();
    expect(creates()).toHaveLength(1);
    expect(backend.events).toHaveLength(1);
  });

  it('sends no series check-in code when check-in is switched off', async () => {
    setPlatform(os);
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Open office hours', location: 'Room 2', summary: 'Drop in.' });
    await type(getExposed(screen.container, 'Monthly dates (including the first)'), '2');
    await press(getExposed(screen.container, 'Workers check in with a code'));
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(creates()[0]?.args).toMatchObject({ p_occurrences: 2, p_check_in_code: null });
    expect(text(screen)).toContain('2 meetings scheduled.');
    expect(text(screen)).not.toContain('First meeting check-in code:');
    expect(text(screen)).not.toContain('For later dates');
  });


  it('sends no check-in code when check-in is switched off', async () => {
    setPlatform(os);
    const screen = await openDesk();
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title: 'Open office hours', location: 'Room 2', summary: 'Drop in.' });
    await press(getExposed(screen.container, 'Workers check in with a code'));
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
    expect(creates()[0]?.args.p_check_in_code).toBeNull();
    expect(text(screen)).toContain('Meeting scheduled. It is in the list below.');
    expect(text(screen)).not.toContain('Check-in code:');
  });
});

describe('the meeting form on its own', () => {
  it('schedules a meeting and tells its desk to reload', async () => {
    const onScheduled = vi.fn();
    view = await render(h(ScheduleMeetingCard, { onScheduled }));
    await settle();
    await press(getExposed(view.container, 'Schedule a meeting'));
    await fill(view, { title: 'New committee member orientation', location: 'Room 4', summary: 'Meet the committee members.' });
    await press(getExposed(view.container, 'Schedule meeting'));
    await settle();
    expect(onScheduled).toHaveBeenCalledTimes(1);
    expect(creates()).toHaveLength(1);
    expect(backend.events[0]?.title).toBe('New committee member orientation');
  });
});

describe('who sees the meeting form', () => {
  it.each<'en' | 'es'>(['en', 'es'])('explains why a meeting draft cannot change its repeat choices (%s)', async (language) => {
    backend.language = language;
    const t = nativeUiText(language);
    const screen = await openDesk();
    await press(getExposed(screen.container, t('Schedule a meeting')));
    await type(getExposed(screen.container, t('Meeting title')), 'Campaign strategy meeting');
    await type(getExposed(screen.container, t('Location, room, or meeting link')), 'Room 2');
    await type(getExposed(screen.container, t('What the meeting is about')), 'Agenda');
    expect(text(screen)).not.toContain(t('Try again or cancel'));
    backend.loseNextReply = true;
    await press(getExposed(screen.container, t('Schedule meeting')));
    await settle();
    const reason = t('Try again or cancel');
    expect([...screen.container.querySelectorAll('div')].some((node) => node.textContent === reason && liveRegionOf(node) === 'polite')).toBe(true);
    for (const key of ['Monthly by weekday', 'After a number of dates', 'On a last date'] satisfies NativeUiKey[]) {
      const choice = getExposed(screen.container, t(key));
      expect(choice.getAttribute('aria-disabled')).toBe('true');
      expect(choice.getAttribute('aria-description')).toBe(reason);
    }
    await press(getExposed(screen.container, t('On a last date')));
    expect(exposedNames(screen.container)).not.toContain(t('Last date (YYYY-MM-DD)'));
  });

  it('takes Going away when a meeting starts while the worker Meetings screen stays open (#12816, ios-advisor-330)', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-12-07T12:29:00Z'));
    backend.roles = ['member'];
    backend.events = [{
      id: 'forum', title: 'Community forum', chapterID: 'other-chapter',
      startsAt: '2026-12-07T12:30:00Z', endsAt: '2026-12-07T14:00:00Z',
      summary: '', location: 'Meeting hall', checkInOffered: false,
    }];
    view = await render(h(LiveLivedInScreen, { featureKey: 'events' }));
    expect(exposedNames(view.container)).toContain('Going');

    // rsvp_to_event refuses after the start (event_past); the meeting ends at 14:00.
    await act(async () => { vi.advanceTimersByTime(61_000); });

    expect(exposedNames(view.container)).not.toContain('Going');
    expect(exposedNames(view.container)).not.toContain("Can't go");
  });

  it('is not offered on the worker Meetings screen', async () => {
    backend.roles = ['member'];
    view = await render(h(LiveLivedInScreen, { featureKey: 'events' }));
    await settle();
    expect(exposedNames(view.container)).not.toContain('Schedule a meeting');
  });

  it('is offered to a campaign chair working as Campaign chair', async () => {
    backend.roles = ['vp'];
    const screen = await openDesk();
    expect(exposedNames(screen.container)).toContain('Schedule a meeting');
  });

  it('reads both refusals in Spanish', async () => {
    backend.language = 'es';
    const t = nativeUiText('es');
    const refusals: readonly (readonly [string, NativeUiKey])[] = [
      ['staff role required', 'Your role cannot schedule meetings for this campaign.'],
      ['staff chapter required', 'This account is not in a campaign, so it cannot schedule a campaign meeting. Ask a campaign Admin to add you to your campaign.'],
    ];
    for (const [message, english] of refusals) {
      backend.refuse = { code: '42501', message };
      const screen = await openDesk();
      await press(getExposed(screen.container, t('Schedule a meeting')));
      await type(getExposed(screen.container, t('Meeting title')), 'Reunión de la sección');
      await type(getExposed(screen.container, t('Location, room, or meeting link')), 'Sala 2');
      await type(getExposed(screen.container, t('What the meeting is about')), 'Agenda.');
      await press(getExposed(screen.container, t('Schedule meeting')));
      await settle();
      expect(t(english)).not.toBe(english);
      expect(text(screen)).toContain(t(english));
      await screen.unmount();
      view = null;
    }
  });

  it('reads in Spanish', async () => {
    backend.language = 'es';
    const screen = await openDesk();
    const t = nativeUiText('es');
    expect(screen.container.querySelector('[role="heading"]')?.textContent).toBe(t('Meetings desk'));
    expect(t('Schedule a meeting')).not.toBe('Schedule a meeting');
    await press(getExposed(screen.container, t('Schedule a meeting')));
    getExposed(screen.container, t('Meeting title'));
    getExposed(screen.container, t('Schedule meeting'));
  });
});

// #13874, phone area 13: a blocked meeting button says what it actually waits
// for, and pressing it neither opens the form nor sends anything.
describe('what the blocked meeting buttons wait for', () => {
  afterEach(() => { meetingReads.value = undefined; });
  const cases: [string, 'en' | 'es', Record<string, unknown>, NativeUiKey][] = [
    ['access being re-checked', 'en', {}, 'Checking your current access…'],
    ['an meetings read refused for this place', 'en', { accessRetired: true }, 'Meetings could not confirm you can schedule here. Press Try again in Meetings to check again.'],
    ['an meetings read refused for this place', 'es', { accessRetired: true }, 'Meetings could not confirm you can schedule here. Press Try again in Meetings to check again.'],
    ['meetings not read yet', 'en', { freshAccess: false }, 'Meetings must load before you schedule. If they could not load, press Try again in Meetings.'],
    ['meetings not read yet', 'es', { freshAccess: false }, 'Meetings must load before you schedule. If they could not load, press Try again in Meetings.'],
  ];
  it.each(cases)('names %s (%s)', async (_, language, props, key) => {
    backend.language = language;
    if (key === 'Checking your current access…') meetingReads.value = { dashboard: true, memberships: false, staff: true };
    const onScheduled = vi.fn();
    view = await render(h(ScheduleMeetingCard, { onScheduled, ...props }));
    await settle();
    const reason = nativeUiText(language)(key);
    const start = getExposed(view.container, nativeUiText(language)('Schedule a meeting'));
    expect(start.getAttribute('aria-disabled')).toBe('true');
    expect(start.getAttribute('aria-description')).toBe(reason);
    await press(start);
    await settle();
    expect(exposedNames(view.container)).not.toContain(nativeUiText(language)('Meeting title'));
    expect(creates()).toHaveLength(0);
    expect(onScheduled).not.toHaveBeenCalled();
  });
});

// #13874 ledger 1776: the meeting Refresh spinner belongs to the
// account and the accepted operation that started it. A refused second press
// leaves it alone, and another account's own Schedule keeps its own spinner.
describe('who shows the meeting Refresh spinner', () => {
  const busyOn = (screen: Rendered, label: string) => getExposed(screen.container, label).getAttribute('aria-busy') === 'true';
  async function scheduleUnlisted(screen: Rendered, title: string) {
    await press(getExposed(screen.container, 'Schedule a meeting'));
    await fill(screen, { title, location: 'Room 2', summary: 'Plan next steps.' });
    await press(getExposed(screen.container, 'Schedule meeting'));
    await settle();
  }

  it.each<'ios' | 'android'>(['ios', 'android'])('keeps Refresh spinning through a refused second press on %s', async (os) => {
    setPlatform(os);
    backend.zone = 'America/New_York';
    let finish!: (value: boolean) => void;
    const onScheduled = vi.fn<() => boolean | Promise<boolean>>().mockReturnValueOnce(false)
      .mockReturnValueOnce(new Promise<boolean>((resolve) => { finish = resolve; }));
    view = await render(h(ScheduleMeetingCard, { onScheduled }));
    const screen = view;
    await settle();
    await scheduleUnlisted(screen, 'Committee orientation');
    expect(text(screen)).toContain('Meeting scheduled. Refresh to see it in the list.');
    const refresh = getExposed(screen.container, 'Refresh');
    await act(async () => { refresh.click(); refresh.click(); });
    await settle();
    // One reread runs, and its control says so until it ends.
    expect(onScheduled).toHaveBeenCalledTimes(2);
    expect(busyOn(screen, 'Refresh')).toBe(true);
    expect(getExposed(screen.container, 'Schedule a meeting').getAttribute('aria-disabled')).toBe('true');
    await act(async () => { finish(true); });
    await settle();
    expect(exposedNames(screen.container)).not.toContain('Refresh');
    expect(text(screen)).toContain('Meeting scheduled. It is in the list below.');
    expect(creates()).toHaveLength(1);
  });

  it.each<'en' | 'es'>(['en', 'es'])('keeps the new account\'s Schedule spinner while the old account\'s refresh runs (%s)', async (language) => {
    backend.zone = 'America/New_York';
    backend.language = language;
    const t = nativeUiText(language);
    let finishOld!: (value: boolean) => void;
    const onScheduled = vi.fn<() => boolean | Promise<boolean>>().mockReturnValueOnce(false)
      .mockReturnValueOnce(new Promise<boolean>((resolve) => { finishOld = resolve; }))
      .mockReturnValue(true);
    view = await render(h(ScheduleMeetingCard, { onScheduled }));
    const screen = view;
    await settle();
    await press(getExposed(screen.container, t('Schedule a meeting')));
    await type(getExposed(screen.container, t('Meeting title')), 'Meeting A');
    await type(getExposed(screen.container, t('Location, room, or meeting link')), 'Hall A');
    await type(getExposed(screen.container, t('What the meeting is about')), 'Agenda A');
    await press(getExposed(screen.container, t('Schedule meeting')));
    await settle();
    await press(getExposed(screen.container, t('Refresh')));
    await settle();
    expect(busyOn(screen, t('Refresh'))).toBe(true);

    // Another account takes the retained card while the first refresh waits.
    backend.person = 'member-b';
    await screen.rerender(h(ScheduleMeetingCard, { onScheduled }));
    await settle();
    let release!: () => void;
    backend.createGate = new Promise<void>((resolve) => { release = resolve; });
    await press(getExposed(screen.container, t('Schedule a meeting')));
    await type(getExposed(screen.container, t('Meeting title')), 'Meeting B');
    await type(getExposed(screen.container, t('Location, room, or meeting link')), 'Hall B');
    await type(getExposed(screen.container, t('What the meeting is about')), 'Agenda B');
    await press(getExposed(screen.container, t('Schedule meeting')));
    await settle();
    // Only the control that started this account's write shows it.
    expect(busyOn(screen, t('Schedule meeting'))).toBe(true);
    if (exposedNames(screen.container).includes(t('Refresh'))) expect(busyOn(screen, t('Refresh'))).toBe(false);

    // The first account's late answer does not clear it.
    await act(async () => { finishOld(true); });
    await settle();
    expect(busyOn(screen, t('Schedule meeting'))).toBe(true);
    if (exposedNames(screen.container).includes(t('Refresh'))) expect(busyOn(screen, t('Refresh'))).toBe(false);

    await act(async () => { release(); });
    await settle();
    expect(creates().map((call) => call.args.p_title)).toEqual(['Meeting A', 'Meeting B']);
    expect(exposedNames(screen.container)).not.toContain(t('Schedule meeting'));
  });

  it('seeds startOpen in the resolved campaign time zone (6:00 PM Pacific, not 3:00 PM) without overwriting a retained edit', async () => {
    backend.zone = 'America/Los_Angeles';
    backend.language = 'en';
    view = await render(h(ScheduleMeetingCard, { startOpen: true, embedded: true, onScheduled: () => true }));
    const screen = view;
    await settle();
    const expected = defaultMeetingStart(new Date(), 'America/Los_Angeles').toLocaleTimeString('en-US', {
      timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    });
    expect(text(screen)).toContain(expected);
    expect(expected).toMatch(/^6:00\s*PM/i);
  });

  it.each<'en' | 'es'>(['en', 'es'])('gives an accurate embedded saved receipt pointing to Meetings in %s without claiming a list below', async (language) => {
    backend.zone = 'America/Los_Angeles';
    backend.language = language;
    const t = nativeUiText(language);
    const onScheduled = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    view = await render(h(ScheduleMeetingCard, { startOpen: true, embedded: true, onScheduled }));
    const screen = view;
    await settle();
    await type(getExposed(screen.container, t('Meeting title')), 'Campaign planning');
    await type(getExposed(screen.container, t('Location, room, or meeting link')), 'Room 204');
    await type(getExposed(screen.container, t('What the meeting is about')), 'Agenda');
    await press(getExposed(screen.container, t('Schedule meeting')));
    await settle();
    const code = String(creates()[0]!.args.p_check_in_code);
    // When Events refresh returned false, never claim confirmed in Events or "list below"
    expect(text(screen)).not.toContain(t('Meeting scheduled. It is in the list below.'));
    expect(text(screen)).not.toContain(t('Meeting scheduled. Refresh to see it in the list.'));
    expect(text(screen)).toContain(t('Meeting scheduled. Refresh to see it in Meetings.'));
    expect(text(screen)).toContain(code);

    // Refresh succeeds -> accurate Events receipt keeping the check-in code
    await press(getExposed(screen.container, t('Refresh')));
    await settle();
    expect(text(screen)).not.toContain(t('Meeting scheduled. It is in the list below.'));
    expect(text(screen)).toContain(t('Meeting scheduled. It is in Meetings.'));
    expect(text(screen)).toContain(code);
  });
});

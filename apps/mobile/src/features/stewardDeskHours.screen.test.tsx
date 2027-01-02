import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubPlainRequire } from '../testing/plainRequire';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { nativeUiText } from '../lib/nativeUiCopy';
import type { LivedInStewardAppointment, LivedInStewardAppointmentsDesk } from '../services/livedIn';
import { refreshMemberConfiguration } from '../services/memberSwitches';

// BUG-UG-NATIVE-STEWARD-DESK-APPOINTMENTS-HAS-NO-HOURS-EDITOR-20261118
// (#9100): the steward desk's Appointments (Work > Casework > Appointments)
// showed Availability "Not Set" with no way to set hours; #9089 had added the
// editor only to the general Appointments screen. A steward opens the desk,
// saves a weekly window, reads it back after reopening, and the general
// Appointments card shows the same saved window.

type Window = { weekday: number; startMinute: number; endMinute: number };

const backend = vi.hoisted(() => ({
  windows: [] as { weekday: number; startMinute: number; endMinute: number }[],
  accepting: null as boolean | null,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  deskReads: 0,
  outcomes: { completed30d: null, noShows30d: null } as LivedInStewardAppointmentsDesk['outcomes'],
  connections: [] as LivedInStewardAppointmentsDesk['connections'],
  blackouts: [] as LivedInStewardAppointmentsDesk['availability']['blackouts'],
  minNoticeMinutes: null as number | null,
  upcoming: [] as LivedInStewardAppointment[],
  recent: [] as LivedInStewardAppointment[],
  language: 'en' as 'en' | 'es',
  chapterVocabulary: false,
  session: { access_token: 'calendar-vocabulary', user: { id: 'member-a' } },
  configuration: vi.fn(),
}));

function rpc(name: string, args: Record<string, unknown> = {}) {
  backend.calls.push({ name, args });
  if (name === 'set_appointment_windows') {
    backend.windows = (args.p_windows as Window[]).map((window) => ({ ...window }));
    // set_appointment_windows creates a missing schedule, and
    // member_appointment_schedules.accepting defaults to true.
    if (backend.accepting === null) backend.accepting = true;
    return { data: { windows: backend.windows.length }, error: null };
  }
  if (name === 'set_appointment_schedule') {
    if (typeof args.p_accepting === 'boolean') backend.accepting = args.p_accepting;
    return { data: { accepting: backend.accepting }, error: null };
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
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) }));
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: () => {} }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York', zones: { released: false } }) }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    session: null, mode: 'authenticated', organizationID: null, chapterMemberships: [], sessionRestricted: false,
    captureAuthenticatedSessionGuard: () => () => true, authorizedRoles: ['steward'], chapterRoles: ['steward'], organizationRoles: [],
    dashboard: { member: { chapterID: 'chapter-fixture', language: backend.language } }, memberLanguage: backend.language,
    sampleHat: null, liveSampleBackend: false,
    ...(backend.chapterVocabulary ? { session: backend.session, organizationID: 'org-fixture' } : {}),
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
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => ({ rpc: async (name: string, args?: Record<string, unknown>) => rpc(name, args) }), session?.user?.id ?? 'member-a'),
  createCapturedSessionRpcClient: () => ({ rpc: backend.configuration }),
  getSupabaseClient: () => ({ rpc: async (name: string, args?: Record<string, unknown>) => rpc(name, args) }),
  loadMobileMemberReportCard: vi.fn(),
}));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(), isCalendarExportAvailable: () => false }));
// The Mobile CI job installs only apps/mobile; this report-card helper reaches
// root web modules. It is not on the steward desk's path.
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
// The desk read returns what set_appointment_windows stored, as
// get_steward_appointments does.
vi.mock('../services/livedIn', () => ({
  loadMobileStewardAppointmentsDesk: async () => {
    backend.deskReads += 1;
    return {
      upcoming: backend.upcoming, recent: backend.recent, outcomes: backend.outcomes, connections: backend.connections,
      availability: {
        timezone: null, accepting: backend.accepting, minNoticeMinutes: backend.minNoticeMinutes, blackouts: backend.blackouts,
        windows: backend.windows.map((window, index) => ({ id: `window-${index}`, ...window })),
      },
    };
  },
}));

import { LiveLivedInScreen } from './LiveLivedInScreens';
import { AppointmentHoursCard } from './AppointmentHoursCard';
import { wrapMeta } from '../lib/lineBreaks';

afterAll(stubPlainRequire({ '../lib/config': { mobileConfig: { supabaseUrl: '' } } }));

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

const text = (view: Rendered) => view.container.textContent ?? '';

let view: Rendered | null = null;

async function openDesk(): Promise<Rendered> {
  view = await render(h(LiveLivedInScreen, { featureKey: 'steward-appointments' }));
  await settle();
  return view;
}

beforeEach(() => {
  backend.windows = [];
  backend.accepting = null;
  backend.calls = [];
  backend.deskReads = 0;
  backend.outcomes = { completed30d: null, noShows30d: null };
  backend.connections = [];
  backend.blackouts = [];
  backend.minNoticeMinutes = null;
  backend.upcoming = [];
  backend.recent = [];
  backend.language = 'en';
  backend.chapterVocabulary = false;
  refreshMemberConfiguration();
  backend.configuration.mockReset().mockResolvedValue({ data: { organizationId: 'org-fixture', labelOverrides: { 'term.chapter': 'Branch' } }, error: null });
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  setPlatform('ios');
  vi.restoreAllMocks();
});

describe.each(['ios', 'android'] as const)('the committee member desk One-on-ones on %s', (os) => {
  it('saves a weekly window and turns bookings on, then reads it back on both One-on-ones screens', async () => {
    setPlatform(os);
    let screen = await openDesk();
    expect(text(screen)).toContain('One-on-one desk');
    expect(text(screen)).toContain('No weekly hours yet');
    // The editor is seeded from the desk's own read, not a second one.
    expect(backend.deskReads).toBe(1);

    await press(getExposed(screen.container, 'Set booking hours'));
    await press(getExposed(screen.container, 'Add hours'));
    await press(getExposed(screen.container, 'End later: Monday 9:00 AM–12:00 PM'));
    await press(getExposed(screen.container, 'Save hours'));
    await settle();

    expect(backend.calls.filter((call) => call.name === 'set_appointment_windows').map((call) => call.args))
      .toEqual([{ p_windows: [{ weekday: 1, startMinute: 540, endMinute: 735 }] }]);
    // No schedule yet: the first save creates it taking bookings, so the
    // switch left on sends no separate schedule call.
    expect(backend.calls.some((call) => call.name === 'set_appointment_schedule')).toBe(false);
    expect(backend.accepting).toBe(true);
    expect(text(screen)).toContain('Booking hours saved.');
    expect(text(screen)).toContain('Monday · 9:00 AM–12:15 PM');
    expect(text(screen)).toContain('Taking bookings');

    await screen.unmount();
    view = null;
    screen = await openDesk();
    expect(text(screen)).toContain('Monday · 9:00 AM–12:15 PM');
    expect(text(screen)).not.toContain('No weekly hours yet');
    await screen.unmount();

    // The general Appointments screen's card reads the same saved windows.
    view = await render(h(AppointmentHoursCard, { t: nativeUiText('en') }));
    await settle();
    expect(text(view)).toContain('Monday · 9:00 AM–12:15 PM');
  });

  it('turns bookings back on from the desk', async () => {
    setPlatform(os);
    backend.windows = [{ weekday: 1, startMinute: 540, endMinute: 720 }];
    backend.accepting = false;
    const screen = await openDesk();
    expect(text(screen)).toContain('Paused');
    await press(getExposed(screen.container, 'Set booking hours'));
    await press(getExposed(screen.container, 'Workers can book time with me'));
    await press(getExposed(screen.container, 'Save hours'));
    await settle();
    expect(backend.calls.find((call) => call.name === 'set_appointment_schedule')?.args).toMatchObject({ p_accepting: true });
    expect(backend.accepting).toBe(true);
    expect(text(screen)).toContain('Taking bookings');
  });

  it('removes a saved window from the desk', async () => {
    setPlatform(os);
    backend.windows = [{ weekday: 2, startMinute: 600, endMinute: 660 }];
    backend.accepting = true;
    const screen = await openDesk();
    expect(text(screen)).toContain('Tuesday · 10:00 AM–11:00 AM');
    await press(getExposed(screen.container, 'Set booking hours'));
    await press(getExposed(screen.container, 'Remove these hours: Tuesday 10:00 AM–11:00 AM'));
    await press(getExposed(screen.container, 'Save hours'));
    await settle();
    expect(backend.windows).toEqual([]);
    expect(text(screen)).toContain('No weekly hours yet');
  });
});

// Record 14768: the desk's saved hours follow the reader's language, as the
// same card does under the Appointments tab; Spanish never writes AM/PM.
it('shows the desk\'s saved booking hours in Spanish', async () => {
  backend.language = 'es';
  backend.windows = [{ weekday: 2, startMinute: 600, endMinute: 660 }];
  backend.accepting = true;
  const screen = await openDesk();
  expect(text(screen)).toContain('Martes · 10:00 a. m.–11:00 a. m.');
  expect(text(screen)).not.toMatch(/\d AM|\d PM/);
});

it.each<['en' | 'es', string[]]>([
  ['en', ['Outcomes', 'OUTCOMES · 30 DAYS', '3 completed', 'No-shows (30 days): 1', 'Availability',
    '4 hours notice', 'Blackout · Dec 1, 2026 → Dec 2, 2026', 'Calendar connections', 'Branch-owned provider account',
    'Google Calendar', 'Requested', 'Microsoft Outlook', 'Disconnected']],
  ['es', ['Resultados', 'RESULTADOS · 30 DÍAS', 'Reuniones individuales completadas: 3', 'Ausencias (30 días): 1', 'Disponibilidad',
    'Aviso previo: 4 horas', 'Período no disponible · 1 dic 2026 → 2 dic 2026', 'Conexiones de calendario', 'Cuenta del proveedor de la campaña',
    'Google Calendar', 'Solicitada', 'Microsoft Outlook', 'Desconectada']],
])('shows committee member outcomes, notice, and connected calendars in %s', async (language, expected) => {
  backend.language = language;
  backend.chapterVocabulary = true;
  backend.outcomes = { completed30d: 3, noShows30d: 1 };
  backend.minNoticeMinutes = 240;
  backend.blackouts = [{ id: 'fixture-blackout', startDate: '2026-12-01', endDate: '2026-12-02' }];
  backend.connections = [
    { id: 'google', provider: 'google', status: 'pending', accountLabel: 'Published Campaign Calendar' },
    { id: 'microsoft', provider: 'microsoft', status: 'revoked', accountLabel: null },
  ];
  const screen = await openDesk();
  for (const label of expected) expect.soft(text(screen)).toContain(label);
  expect.soft(text(screen)).toContain('Published Campaign Calendar');
  expect.soft(backend.deskReads).toBe(1);
  // Ledger 1146: the hours card reads the group clocks once (to name a first
  // save's zone); nothing else is called and nothing is written.
  expect(backend.calls.filter((call) => call.name !== 'get_group_time_zones')).toEqual([]);
  expect(backend.calls.filter((call) => call.name === 'get_group_time_zones').length).toBeLessThanOrEqual(1);
  expect(backend.configuration.mock.calls).toEqual(language === 'en' ? [['get_member_organization_configuration']] : []);
});

it.each<['en' | 'es', string[]]>([
  ['en', ['Not available', 'No-shows (30 days): —', 'No calendar connections', 'The branch connects its own Google or Microsoft calendar before free/busy sync activates.']],
  ['es', ['No disponible', 'Ausencias (30 días): —', 'No hay conexiones de calendario', 'La campaña debe conectar un calendario de Google o Microsoft para sincronizar la disponibilidad.']],
])('says that committee member figures and calendar connections are unavailable in %s', async (language, expected) => {
  backend.language = language;
  backend.chapterVocabulary = true;
  const screen = await openDesk();
  for (const label of expected) expect(text(screen)).toContain(label);
});

it.each<['en' | 'es', string[]]>([
  ['en', [
    'Your upcoming and recent meetings with workers, and what came of them.',
    'Upcoming · 0', 'Recent · 0',
    'No upcoming one-on-ones', 'Booked worker one-on-ones will appear here.',
    'No recent one-on-ones', 'Completed and missed one-on-ones will appear here.',
  ]],
  ['es', [
    'Tus reuniones próximas y recientes con trabajadores, y en qué terminaron.',
    'Próximas · 0', 'Recientes · 0',
    'No hay reuniones individuales próximas', 'Aquí aparecerán las reuniones individuales que reserven los trabajadores.',
    'No hay reuniones individuales recientes', 'Aquí aparecerán las reuniones individuales completadas y aquellas a las que no se asistió.',
  ]],
])('uses the app language for one-on-one headings and empty states in %s', async (language, expected) => {
  backend.language = language;
  const screen = await openDesk();
  const contents = text(screen);

  for (const line of expected) expect(contents).toContain(line);
});

describe('the committee member desk One-on-ones in Spanish', () => {
  it('shows the editor in Spanish', async () => {
    backend.language = 'es';
    const screen = await openDesk();
    const t = nativeUiText('es');
    expect(text(screen)).toContain(t('Your booking hours'));
    expect(t('Your booking hours')).not.toBe('Your booking hours');
    getExposed(screen.container, t('Set booking hours'));
  });
});

it.each<[string, string | null, string]>([
  ['2026-11-24T15:00:00Z', '2026-11-24T15:30:00Z', 'Tue, Nov 24, 2026, 10:00 – 10:30 AM ET'],
  ['2026-11-24T15:00:00Z', null, 'Tue, Nov 24, 2026, 10:00 AM ET'],
  ['2026-11-25T04:45:00Z', '2026-11-25T05:15:00Z', 'Tue, Nov 24, 2026, 11:45 PM ET – Wed, Nov 25, 2026, 12:15 AM ET'],
  ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z', 'Sun, Nov 1, 2026, 1:30 AM EDT – Sun, Nov 1, 2026, 1:30 AM EST'],
])('shows the correct range for endpoints %s and %s on the Committee desk', async (startsAt, endsAt, label) => {
  backend.upcoming = [{
    id: 'range-fixture', memberName: 'Rae Fixture', type: 'office_hours', durationMinutes: 30, startsAt, endsAt,
    place: 'Room 2', status: 'confirmed', reasonCategory: null, routedVia: null,
  }];
  const screen = await openDesk();

  // #14914: each time and its zone stay on one line.
  expect(text(screen)).toContain(`${wrapMeta(label)} · Room 2`);
});

function appointment(memberName: string, startsAt: string, status = 'cancelled'): LivedInStewardAppointment {
  return {
    id: memberName, memberName, type: 'office_hours', durationMinutes: 30, startsAt, endsAt: null,
    place: '', status, reasonCategory: null, routedVia: null,
  };
}

it.each<{ language: 'en' | 'es'; type: string; reason: string; statuses: string[] }>([
  { language: 'en', type: 'OFFICE HOURS', reason: 'Reason: Scheduling', statuses: ['Confirmed', 'Cancelled', 'Completed', 'No-show'] },
  { language: 'es', type: 'HORAS DE OFICINA', reason: 'Motivo: Horarios', statuses: ['Confirmada', 'Cancelada', 'Completada', 'No asistió'] },
])('uses shared type, status and reason labels on the committee card in $language', async ({ language, type, reason, statuses }) => {
  backend.language = language;
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-25T15:00:00Z'));
  backend.upcoming = [{
    ...appointment('Upcoming booking', '2026-11-26T15:00:00Z', 'confirmed'),
    reasonCategory: 'scheduling',
  }];
  backend.recent = [
    appointment('Cancelled booking', '2026-11-24T15:00:00Z'),
    appointment('Completed booking', '2026-11-24T16:00:00Z', 'completed'),
    appointment('Missed booking', '2026-11-24T17:00:00Z', 'no_show'),
  ];

  const screen = await openDesk();
  const contents = text(screen);
  expect(contents).toContain(type);
  expect(contents).toContain(reason);
  for (const label of statuses) expect(contents).toContain(label);
  expect(contents.match(/(?:Reason|Motivo):/g)).toHaveLength(1);
});

const appointmentHeadings = (view: Rendered) =>
  Array.from(view.container.querySelectorAll('[role="heading"]'), (heading) => heading.textContent);

it.each<[typeof backend.language, string, string, string]>([
  ['en', 'Upcoming · 1', 'In progress', 'Needs an outcome'],
  ['es', 'Próximas · 1', 'En curso', 'Pendientes de resultado'],
])('counts only future bookings as Upcoming and keeps ended bookings visible in %s', async (language, upcoming, inProgress, needsOutcome) => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-25T15:00:00Z'));
  backend.language = language;
  setPlatform(language === 'en' ? 'ios' : 'android');
  backend.upcoming = [
    { ...appointment('Ended booking', '2026-11-25T14:30:00Z', 'confirmed'), endsAt: '2026-11-25 10:00:00.000000-05' },
    { ...appointment('Current booking', '2026-11-25T14:50:00Z', 'confirmed'), endsAt: '2026-11-25T15:20:00Z' },
    appointment('Future booking', '2026-11-26T15:00:00Z', 'confirmed'),
  ];
  backend.recent = [appointment('Completed booking', '2026-11-24T15:00:00Z', 'completed')];

  const screen = await openDesk();

  expect(appointmentHeadings(screen).slice(1, 9)).toEqual([
    upcoming, 'Future booking', inProgress, 'Current booking', needsOutcome, 'Ended booking',
    language === 'es' ? 'Recientes · 1' : 'Recent · 1', 'Completed booking',
  ]);
  expect(text(screen)).toContain(language === 'es' ? 'Registra los resultados' : 'Record outcomes');
});

it.each<[typeof backend.language, string]>([
  ['en', 'Cancelled upcoming one-on-ones'],
  ['es', 'Reuniones individuales próximas canceladas'],
])('separates upcoming cancellations from Recent in %s', async (language, cancelledHeading) => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-25T15:00:00Z'));
  backend.language = language;
  backend.upcoming = [appointment('Future confirmed booking', '2026-11-26T15:00:00Z', 'confirmed')];
  backend.recent = [
    appointment('Later cancellation', '2026-11-27 10:00:00.123456-05'),
    appointment('Earlier cancellation', '2026-11-26T15:00:00Z'),
    appointment('Cancellation at the start time', '2026-11-25T15:00:00Z'),
    appointment('Completed booking', '2026-11-24T15:00:00Z', 'completed'),
    appointment('Past cancellation', '2026-11-23T15:00:00Z'),
    appointment('Cancellation with unknown date', 'unavailable'),
  ];

  const screen = await openDesk();

  expect(appointmentHeadings(screen).slice(1, 11)).toEqual([
    language === 'es' ? 'Próximas · 1' : 'Upcoming · 1',
    'Future confirmed booking',
    cancelledHeading,
    'Later cancellation',
    'Earlier cancellation',
    language === 'es' ? 'Recientes · 4' : 'Recent · 4',
    'Cancellation at the start time',
    'Completed booking',
    'Past cancellation',
    'Cancellation with unknown date',
  ]);
});

it('keeps a past-only desk under Recent', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-25T15:00:00Z'));
  backend.recent = [appointment('Past cancellation', '2026-11-24T15:00:00Z')];

  const screen = await openDesk();

  expect(appointmentHeadings(screen)).not.toContain('Cancelled upcoming one-on-ones');
  expect(appointmentHeadings(screen)).toContain('Recent · 1');
  expect(text(screen)).toContain('Past cancellation');
});

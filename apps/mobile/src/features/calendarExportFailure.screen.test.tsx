import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { CalendarExportAuthorizationError, calendarRecordGone } from '../lib/calendarExportFailure';
import { liveRegionOf } from '../testing/liveRegion';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { PinnedHeaderScreen } from '../components/PinnedHeader';
import type { MobileAppointmentHistory } from '../services/supabase';
import type * as LivedInService from '../services/livedIn';

// #9462 (M2-11 and its appointment twin): a failed "Add to calendar" said the
// event or appointment was gone for every failure, a lost connection included.
// Now only a read that found the record gone says so; any other failure says it
// could not be added. Both screens run on the shared React Native stand-in.

const backend = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  eventFixtures: vi.fn<() => LivedInService.LivedInEvent[] | undefined>(),
  eventFailure: null as unknown,
  appointmentFailure: null as unknown,
  exportResult: 'saved' as 'saved' | 'unavailable',
  // When set, the real event read runs against this row.
  eventRow: null as Record<string, unknown> | null,
  historyFailure: null as unknown,
  olderHistoryFailure: null as unknown,
  cancelled: [] as string[],
  secondAppointment: false,
  announced: [] as string[],
}));

vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
const nav = vi.hoisted(() => ({
  back: vi.fn(),
  replace: vi.fn(),
  setOptions: vi.fn(),
  hardwareBack: null as null | (() => boolean),
}));
// #13175: the Pareto chart on this screen draws with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', async () => ({
  ...await import('../testing/reactNativeStandIn'),
  BackHandler: { addEventListener: (_event: string, callback: () => boolean) => {
    nav.hardwareBack = callback;
    return { remove: () => { if (nav.hardwareBack === callback) nav.hardwareBack = null; } };
  } },
}));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({
  useIsFocused: () => true,
  useNavigation: () => nav,
  useRouter: () => ({ canGoBack: () => true, back: nav.back, replace: nav.replace }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../components/TopChrome', () => ({
  FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children),
  withAlpha: (hex: string) => hex,
}));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    session: null, mode: 'authenticated', organizationID: null, chapterMemberships: [], sessionRestricted: false,
    captureAuthenticatedSessionGuard: () => () => true, authorizedRoles: ['member'], chapterRoles: [], organizationRoles: [],
    dashboard: { member: { chapterID: 'chapter-fixture', language: backend.language } }, memberLanguage: backend.language,
    sampleHat: null, liveSampleBackend: false,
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
vi.mock('./AppointmentBookingCard', () => ({ AppointmentBookingCard: () => null }));
vi.mock('./AppointmentHoursCard', () => ({ AppointmentHoursCard: () => null }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => null }));
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => (message: string) => { backend.announced.push(message); return () => { backend.cancelled.push(message); }; } }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn() } }));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(async () => backend.exportResult), isCalendarExportAvailable: () => true }));
const future = () => new Date(Date.now() + 3 * 24 * 60 * 60 * 1_000).toISOString();
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string } } | null) => ({ ...stubSessionWriter(() => null, session?.user?.id ?? 'member-a'), check: async () => 'current' }),
  getSupabaseClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: backend.eventRow, error: null }) }) }) }) }),
  assertFreshMobileCalendarSession: async () => 'member-a',
  loadMobileMemberReportCard: vi.fn(),
  loadMobileAppointments: async () => [
    { id: 'appointment-1', startsAt: future(), endsAt: future(), status: 'confirmed', appointmentType: 'office_hours' },
    ...backend.secondAppointment ? [{ id: 'appointment-2', startsAt: future(), endsAt: future(), status: 'confirmed', appointmentType: 'grievance_followup' }] : [],
  ],
  loadMobileSupervisedAppointments: async () => [],
  // A pending promise holds the read open (ledger 807 overlap); anything else is the failure.
  loadMobileAppointmentHistory: async (_appointmentID: string, before: { createdAt: string; id: string } | null = null) => {
    const outcome = before ? backend.olderHistoryFailure : backend.historyFailure;
    if (outcome instanceof Promise) return outcome;
    throw outcome;
  },
  prepareAuthorizedAppointmentCalendarExport: async () => {
    if (backend.appointmentFailure) throw backend.appointmentFailure;
    return { title: 'Office hours', startsAt: future(), endsAt: future(), location: 'Hall', notes: '' };
  },
}));
vi.mock('../services/livedIn', async (importOriginal) => {
  const real: typeof LivedInService = await importOriginal();
  return {
    loadMobileEventsHistory: async () => backend.eventFixtures() ?? [{
      id: 'event-1', chapterID: 'chapter-fixture', title: 'Campaign meeting', summary: '', startsAt: future(), endsAt: null, location: 'Hall',
      eventKind: 'meeting', eventDate: null, cancelled: false, cancellationReason: null, rsvp: null, checkedInAt: null, checkInOffered: false, rsvpOpen: true,
    }],
    prepareAuthorizedEventCalendarExport: async (id: string, now: number) => {
      if (backend.eventRow) return real.prepareAuthorizedEventCalendarExport(id, now);
      throw backend.eventFailure;
    },
  };
});

import { LiveLivedInScreen } from './LiveLivedInScreens';
import { LiveAppointmentsFeature } from './LiveAppointmentsFeature';

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const text = (screen: Rendered) => screen.container.textContent ?? '';

let view: Rendered | null = null;
async function addToCalendar(screen: 'events' | 'appointments'): Promise<string> {
  view = await render(screen === 'events' ? h(LiveLivedInScreen, { featureKey: 'events' }) : h(LiveAppointmentsFeature));
  await settle();
  const label = backend.language === 'es' ? 'Añadir al calendario' : 'Add to calendar';
  await press(getExposed(view.container, label));
  await settle();
  return text(view);
}

// What the services throw: the tagged "gone" error, or a failure the code
// cannot tell apart (a lost connection, a session it could not confirm).
const gone = () => calendarRecordGone('Meeting export is no longer authorized.');
const offline = () => new TypeError('Network request failed');
const noSession = () => new Error('Calendar export requires a current session.');

beforeEach(() => { backend.language = 'en'; backend.eventFixtures.mockReset(); backend.announced = []; backend.eventFailure = null; backend.appointmentFailure = null; backend.exportResult = 'saved'; backend.eventRow = null; backend.historyFailure = null; backend.olderHistoryFailure = null; backend.cancelled = []; backend.secondAppointment = false; });
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

it.each<[NativeLanguage, string, string, string, string]>([
  ['es', 'en-US', 'dom, 6 dic 2026', 'Fecha límite', 'No se reciben confirmaciones'],
  ['en', 'es-US', 'Sun, Dec 6, 2026', 'Deadline', 'Not collecting RSVPs'],
])('renders Meetings in saved %s even when the phone uses %s', async (language, phoneLocale, date, kind, closed) => {
  backend.language = language;
  const meeting: LivedInService.LivedInEvent = {
    id: 'event-1', chapterID: 'chapter-fixture', title: 'Campaign meeting', summary: '', location: 'Hall',
    startsAt: '2026-12-07T00:00:00.000Z', endsAt: null, eventKind: 'meeting', eventDate: null,
    cancelled: false, cancellationReason: null, rsvp: 'going', checkedInAt: null, checkInOffered: false, rsvpOpen: false,
  };
  backend.eventFixtures.mockReturnValue([
    meeting,
    { ...meeting, id: 'event-2', title: 'Practice filing', eventDate: '2026-12-08', eventKind: 'deadline' },
    { ...meeting, id: 'event-3', title: 'Workshop', rsvp: 'not_going' },
    { ...meeting, id: 'event-4', title: 'Welcome hour', rsvp: null },
    { ...meeting, id: 'event-5', title: 'Open house', cancelled: true },
  ]);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T12:00:00Z'));
  const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
  const phone = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (this: Intl.DateTimeFormat) {
    return { ...resolvedOptions.call(this), locale: phoneLocale };
  });
  try {
    view = await render(h(LiveLivedInScreen, { featureKey: 'events' }));
    await settle();
    const shown = text(view);
    expect.soft(shown).toContain(date);
    expect.soft(shown).toContain(kind);
    expect.soft(shown).toContain(closed);
    expect(shown).toContain('EST');
    expect(shown).toContain('Campaign meeting');
    expect(shown).toContain('Practice filing');
    expect(shown).toContain(language === 'es' ? 'Sin confirmación de asistencia' : 'No RSVP');
    expect(shown).toContain(language === 'es' ? 'Cancelado' : 'Cancelled');
    if (language === 'es') {
      expect.soft(shown).toContain('5 reuniones');
      expect.soft(shown).toContain('REUNIÓN');
      expect.soft(shown).toContain('Asistiré');
      expect.soft(shown).toContain('No asistiré');
      expect.soft(shown).toContain('Sin control de asistencia');
      expect(shown).not.toContain('See campaign meetings, say whether you are going, and check in.');
    }
  } finally {
    phone.mockRestore();
    clock.mockRestore();
  }
});

const PLATFORMS = ['ios', 'android'] as const;

describe.each(PLATFORMS)('a failed Add to calendar on %s', (os) => {
  it('says a meeting could not be added when its read fails', async () => {
    setPlatform(os);
    backend.eventFailure = offline();
    const shown = await addToCalendar('events');
    expect(shown).toContain('The meeting could not be added to your calendar. Check your connection and try again.');
    expect(shown).not.toContain('That meeting is no longer available.');
    // TalkBack hears the polite error region; VoiceOver hears the queue.
    expect(backend.announced).toEqual(os === 'ios' ? ['The meeting could not be added to your calendar. Check your connection and try again.'] : []);
  });

  it('says a meeting is no longer available only when the read found it gone', async () => {
    setPlatform(os);
    backend.eventFailure = gone();
    expect(await addToCalendar('events')).toContain('That meeting is no longer available.');
  });

  it('says a meeting staff turned into a date-only meeting (no start time) is no longer available, through the real read', async () => {
    setPlatform(os);
    backend.eventRow = { id: 'event-1', title: 'Campaign meeting', starts_at: null, ends_at: null, event_kind: 'date_only', event_date: '2026-12-01', location: null, cancelled_at: null };
    const shown = await addToCalendar('events');
    expect(shown).toContain('That meeting is no longer available.');
    expect(shown).not.toContain('Check your connection');
  });

  it('says a one-on-one could not be added when its read fails, and speaks it', async () => {
    setPlatform(os);
    backend.appointmentFailure = offline();
    const shown = await addToCalendar('appointments');
    expect(shown).toContain('The one-on-one could not be added to your calendar. Check your connection and try again.');
    expect(shown).not.toContain('That one-on-one is no longer available.');
    expect(backend.announced).toEqual(['The one-on-one could not be added to your calendar. Check your connection and try again.']);
  });

  it('says a one-on-one is no longer available only when the read found it gone', async () => {
    setPlatform(os);
    backend.appointmentFailure = calendarRecordGone('One-on-one export is no longer authorized.');
    expect(await addToCalendar('appointments')).toContain('That one-on-one is no longer available.');
  });

  it.each([['offline', offline], ['session not confirmed', noSession]])('says a meeting could not be added when the failure is %s, not that it is gone', async (_label, failure) => {
    setPlatform(os);
    backend.eventFailure = failure();
    const shown = await addToCalendar('events');
    expect(shown).toContain('The meeting could not be added to your calendar. Check your connection and try again.');
    expect(shown).not.toContain('That meeting is no longer available.');
    // TalkBack hears the polite error region; VoiceOver hears the queue.
    expect(backend.announced).toEqual(os === 'ios' ? ['The meeting could not be added to your calendar. Check your connection and try again.'] : []);
  });


  it.each([['offline', offline], ['session not confirmed', noSession]])('says a one-on-one could not be added when the failure is %s, and speaks it', async (_label, failure) => {
    setPlatform(os);
    backend.appointmentFailure = failure();
    const shown = await addToCalendar('appointments');
    expect(shown).toContain('The one-on-one could not be added to your calendar. Check your connection and try again.');
    expect(shown).not.toContain('That one-on-one is no longer available.');
    expect(backend.announced).toEqual(['The one-on-one could not be added to your calendar. Check your connection and try again.']);
  });
});

const signInFailureCopy: Record<NativeLanguage, Record<CalendarExportAuthorizationError['reason'], [string, string]>> = {
  en: {
    unverified: [
      'We couldn’t verify your sign-in to add this meeting to your calendar. Check your sign-in and connection, then try again.',
      'We couldn’t verify your sign-in to add this one-on-one to your calendar. Check your sign-in and connection, then try again.',
    ],
    'two-step-required': [
      'Complete two-step verification before adding this meeting to your calendar.',
      'Complete two-step verification before adding this one-on-one to your calendar.',
    ],
    'account-changed': [
      'Your signed-in account changed before this meeting could be added. Reopen Meetings and try again.',
      'Your signed-in account changed before this one-on-one could be added. Reopen One-on-ones and try again.',
    ],
  },
  es: {
    unverified: [
      'No pudimos verificar tu inicio de sesión para agregar esta reunión a tu calendario. Revisa tu sesión y tu conexión, y vuelve a intentarlo.',
      'No pudimos verificar tu inicio de sesión para agregar esta reunión individual a tu calendario. Revisa tu sesión y tu conexión, y vuelve a intentarlo.',
    ],
    'two-step-required': [
      'Completa la verificación en dos pasos antes de agregar esta reunión a tu calendario.',
      'Completa la verificación en dos pasos antes de agregar esta reunión individual a tu calendario.',
    ],
    'account-changed': [
      'Tu cuenta activa cambió antes de que se pudiera agregar esta reunión. Vuelve a abrir Reuniones e inténtalo de nuevo.',
      'Tu cuenta activa cambió antes de que se pudiera agregar esta reunión individual. Vuelve a abrir Reuniones individuales e inténtalo de nuevo.',
    ],
  },
};

describe.each<NativeLanguage>(['en', 'es'])('Add to calendar sign-in feedback in %s', (language) => {
  it.each<CalendarExportAuthorizationError['reason']>(['unverified', 'two-step-required', 'account-changed'])(
    'names %s in both Meetings and One-on-ones and announces it on Android', async (reason) => {
      setPlatform('android');
      backend.language = language;
      const [eventCopy, appointmentCopy] = signInFailureCopy[language][reason];
      backend.eventFailure = new CalendarExportAuthorizationError(reason, 'Private authorization details');
      expect(await addToCalendar('events')).toContain(eventCopy);
      const eventElements = view?.container.querySelectorAll('div') ?? [];
      expect([...eventElements].some((item) => item.textContent === eventCopy && liveRegionOf(item) === 'polite')).toBe(true);
      await view?.unmount();

      backend.appointmentFailure = new CalendarExportAuthorizationError(reason, 'Private authorization details');
      expect(await addToCalendar('appointments')).toContain(appointmentCopy);
      expect(backend.announced).toEqual([appointmentCopy]);
    },
  );
});

describe('a failed Add to calendar in Spanish', () => {
  it('tells both causes in Spanish on both screens', async () => {
    backend.language = 'es';
    backend.eventFailure = offline();
    expect(await addToCalendar('events')).toContain('No se pudo agregar la reunión a tu calendario. Revisa tu conexión y vuelve a intentarlo.');
    await view?.unmount();
    backend.appointmentFailure = calendarRecordGone('One-on-one export is no longer authorized.');
    expect(await addToCalendar('appointments')).toContain('Esa reunión individual ya no está disponible.');
    await view?.unmount();
    backend.appointmentFailure = offline();
    expect(await addToCalendar('appointments')).toContain('No se pudo agregar la reunión individual a tu calendario. Revisa tu conexión y vuelve a intentarlo.');
    await view?.unmount();
    backend.eventFailure = gone();
    expect(await addToCalendar('events')).toContain('Esa reunión ya no está disponible.');
  });

  it.each<[NativeLanguage, string]>([
    ['en', 'No calendar app on this phone could take that one-on-one.'],
    ['es', 'Ninguna aplicación de calendario de este teléfono pudo añadir la reunión individual.'],
  ])('translates the unavailable calendar app notice on One-on-ones in %s', async (language, expected) => {
    backend.language = language;
    backend.exportResult = 'unavailable';
    expect(await addToCalendar('appointments')).toContain(expected);
  });
});

// #9462 (wave 3, LiveAppointmentsFeature history): opening an appointment's
// history said "That appointment history is no longer available." for every
// failure. Only the read's "gone" answer says that now.
describe.each(PLATFORMS)('a failed one-on-one history on %s', (os) => {
  async function openHistory(): Promise<string> {
    view = await render(h(LiveAppointmentsFeature));
    await settle();
    const t = nativeUiText(backend.language);
    const card = exposedNames(view.container).find((name) => name.startsWith(`${t('Office hours')}, ${t('Confirmed')}`));
    if (!card) throw new Error(`No one-on-one card among: ${exposedNames(view.container).join(' | ')}`);
    await press(getExposed(view.container, card));
    await settle();
    return text(view);
  }

  it('identifies a connection failure and speaks it', async () => {
    setPlatform(os);
    backend.historyFailure = offline();
    const shown = await openHistory();
    expect(shown).toContain('That one-on-one history could not be loaded. Check your connection and try again.');
    expect(shown).not.toContain('That one-on-one history is no longer available.');
    expect(backend.announced).toEqual(['That one-on-one history could not be loaded. Check your connection and try again.']);
  });

  it('gives an unknown initial failure a neutral retry message', async () => {
    setPlatform(os);
    backend.historyFailure = noSession();
    const line = 'That one-on-one history could not be loaded. Try again.';
    expect(await openHistory()).toContain(line);
    expect(backend.announced).toEqual([line]);
    if (!view) throw new Error('One-on-one history did not render');
    expect(exposedNames(view.container)).toContain('Retry history');
  });

  const olderFailures = [
    {
      failure: { status: 429 },
      en: 'The service is limiting one-on-one history requests. Wait a moment and try again.',
      es: 'El servicio está limitando las solicitudes del historial de reuniones individuales. Espera un momento y vuelve a intentarlo.',
    },
    {
      failure: offline(),
      en: 'That one-on-one history could not be loaded. Check your connection and try again.',
      es: 'No se pudo cargar el historial de esa reunión individual. Revisa tu conexión y vuelve a intentarlo.',
    },
    {
      failure: { status: 401, code: 'PGRST301' },
      en: 'Sign in again to load this one-on-one’s history.',
      es: 'Vuelve a iniciar sesión para cargar el historial de esta reunión individual.',
    },
    {
      failure: { status: 403, code: '42501', message: 'permission denied for function get_appointment_history' },
      en: 'Access to one-on-one history was refused. Return to One-on-ones.',
      es: 'Se denegó el acceso al historial de la reunión individual. Regresa a Reuniones individuales.',
    },
    {
      failure: { status: 503, code: '42501', message: 'history unavailable' },
      en: 'The service couldn’t load the one-on-one history. Try again in a moment.',
      es: 'El servicio no pudo cargar el historial de la reunión individual. Vuelve a intentarlo en un momento.',
    },
    {
      failure: { status: 400, code: '22023', message: 'history unavailable' },
      en: 'The service couldn’t verify your sign-in. Sign in again to load this one-on-one’s history.',
      es: 'El servicio no pudo verificar tu inicio de sesión. Vuelve a iniciar sesión para cargar el historial de esta reunión individual.',
    },
    {
      failure: calendarRecordGone('One-on-one history could not be loaded.'),
      en: 'That one-on-one history is no longer available.',
      es: 'El historial de esa reunión individual ya no está disponible.',
    },
    {
      failure: new Error('Unexpected reply'),
      en: 'That one-on-one history could not be loaded. Try again.',
      es: 'No se pudo cargar el historial de esa reunión individual. Vuelve a intentarlo.',
    },
  ];
  describe.each<'en' | 'es'>(['en', 'es'])('older one-on-one history in %s', (language) => {
    it.each(olderFailures)('speaks $en and keeps the loaded history and retry', async ({ failure, ...copy }) => {
      setPlatform(os);
      backend.language = language;
      const head: MobileAppointmentHistory = {
        appointment: { id: 'appointment-1', startsAt: future(), endsAt: future(), status: 'confirmed', appointmentType: 'office_hours' },
        items: [{ id: 'booked', action: 'booked', actorKind: 'member', createdAt: future(), detail: {} }],
        nextBefore: future(), nextBeforeID: 'booked',
      };
      backend.historyFailure = Promise.resolve(head);
      backend.olderHistoryFailure = failure;
      await openHistory();
      if (!view) throw new Error('One-on-one history did not render');
      const t = nativeUiText(language);
      const loadOlder = t('Load older history');
      await press(getExposed(view.container, loadOlder));
      await settle();
      expect(text(view)).toContain(copy[language]);
      expect(text(view)).toContain(t('One-on-one history'));
      expect(text(view)).toContain(t('Booked'));
      expect(backend.announced).toEqual([copy[language]]);
      expect(exposedNames(view.container)).toContain(loadOlder);
      backend.olderHistoryFailure = Promise.resolve({
        ...head,
        items: [{ id: 'rescheduled', action: 'rescheduled', actorKind: 'member', createdAt: future(), detail: {} }],
        nextBefore: null, nextBeforeID: null,
      });
      await press(getExposed(view.container, loadOlder));
      await settle();
      expect(text(view)).not.toContain(copy[language]);
      expect(text(view)).toContain(t('Booked'));
      expect(text(view)).toContain(t('Rescheduled'));
      expect(exposedNames(view.container)).not.toContain(loadOlder);
      expect(backend.cancelled).toEqual([copy[language]]);
    });
  });

  it('says the history is no longer available only when the read found it gone', async () => {
    setPlatform(os);
    backend.historyFailure = calendarRecordGone('One-on-one history could not be loaded.');
    expect(await openHistory()).toContain('That one-on-one history is no longer available.');
  });

  it('tells both in Spanish', async () => {
    setPlatform(os);
    backend.language = 'es';
    backend.historyFailure = offline();
    expect(await openHistory()).toContain('No se pudo cargar el historial de esa reunión individual. Revisa tu conexión y vuelve a intentarlo.');
    await view?.unmount();
    backend.historyFailure = calendarRecordGone('One-on-one history could not be loaded.');
    expect(await openHistory()).toContain('El historial de esa reunión individual ya no está disponible.');
  });

  // The failure line for one appointment's history must not be
  // spoken after the person has opened another one.
  it('cancels a pending history failure line when another one-on-one is opened', async () => {
    setPlatform(os);
    backend.secondAppointment = true;
    backend.historyFailure = offline();
    view = await render(h(LiveAppointmentsFeature));
    await settle();
    const names = exposedNames(view.container);
    const first = names.find((name) => name.startsWith('Office hours, Confirmed'));
    const second = names.find((name) => name.startsWith('Issue follow-up, Confirmed'));
    if (!first || !second) throw new Error(`Missing one-on-one cards among: ${names.join(' | ')}`);
    await press(getExposed(view.container, first));
    await settle();
    const line = 'That one-on-one history could not be loaded. Check your connection and try again.';
    expect(backend.announced).toEqual([line]);
    expect(backend.cancelled).toEqual([]);
    backend.historyFailure = new Promise(() => {});
    await press(getExposed(view.container, second));
    await settle();
    expect(backend.cancelled).toEqual([line]);
  });
});

describe('Back from a native one-on-one history', () => {
  const emptyHistory = (): MobileAppointmentHistory => ({
    appointment: { id: 'appointment-1', startsAt: future(), endsAt: future(), status: 'confirmed', appointmentType: 'office_hours' },
    items: [],
    nextBefore: null,
    nextBeforeID: null,
  });
  async function openHistoryCard() {
    nav.back.mockClear();
    nav.setOptions.mockClear();
    view = await render(h(PinnedHeaderScreen, { language: 'en', screenName: 'One-on-ones' }, h(LiveAppointmentsFeature)));
    await settle();
    const card = exposedNames(view.container).find((name) => name.startsWith('Office hours, Confirmed'));
    if (!card) throw new Error('Missing the seeded office-hours one-on-one');
    await press(getExposed(view.container, card));
    await settle();
    return { ...view, card };
  }

  it('returns from history to the one-on-one list before leaving the feature on iOS', async () => {
    backend.historyFailure = Promise.resolve(emptyHistory());
    const shown = await openHistoryCard();
    expect(text(shown)).toContain('One-on-one history');
    await press(getExposed(shown.container, 'Back'));
    expect(nav.back).not.toHaveBeenCalled();
    expect(text(shown)).not.toContain('One-on-one history');
    expect(exposedNames(shown.container)).toContain(shown.card);
    expect(nav.setOptions.mock.calls).toEqual([[{ gestureEnabled: false }], [{ gestureEnabled: true }]]);
    await press(getExposed(shown.container, 'Back'));
    expect(nav.back).toHaveBeenCalledOnce();
  });

  it('dismisses the pending read on Android Back and ignores its late result', async () => {
    setPlatform('android');
    let resolveHistory: (value: MobileAppointmentHistory) => void = () => { throw new Error('Read is not pending'); };
    backend.historyFailure = new Promise<MobileAppointmentHistory>((resolve) => { resolveHistory = resolve; });
    const shown = await openHistoryCard();
    expect(text(shown)).toContain('Loading history');
    await act(async () => { expect(nav.hardwareBack?.()).toBe(true); });
    expect(text(shown)).not.toContain('Loading history');
    await act(async () => { resolveHistory(emptyHistory()); });
    expect(text(shown)).not.toContain('One-on-one history');
    expect(exposedNames(shown.container)).toContain(shown.card);
    expect(nav.hardwareBack).toBeNull();
  });
});

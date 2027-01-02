import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act } from 'react';
import { Alert } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetPasswordSignIn, passwordSignIn } from '../testing/passwordSignIn';
import { exposedNames, getExposed, press, render, setPlatform, type } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { RevealContext, type KeyboardReveal } from '../components/keyboardRevealContext';
import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal } from '../testing/keyboardRevealStandIn';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import palette from '../theme/palette.json';
import { AppointmentBookingCard } from './AppointmentBookingCard';
import { AppointmentHoursCard } from './AppointmentHoursCard';
import { UnansweredBookingNotice } from './unansweredBookings';
import { LiveAppointmentsFeature } from './LiveAppointmentsFeature';
import { slotSearchSpan } from '../lib/appointmentBooking';
import { nativeUiText } from '../lib/nativeUiCopy';
import { wrapMeta } from '../lib/lineBreaks';
import type { MobileAppointment, MobileAppointmentHistory } from '../services/supabase';

// BUG-UG-NATIVE-IOS-APPOINTMENTS-NO-HOURS-OR-BOOKING-20261117:
// drives the phone's Appointments screen against a stand-in backend that
// answers the website's own RPCs: a steward saves a weekly window and sees it
// again after reopening the screen, and a member books an open time next week
// and sees the booked row in their list.

type Window = { weekday: number; startMinute: number; endMinute: number };
type Rendered = Awaited<ReturnType<typeof render>>;

const backend = vi.hoisted(() => ({
  windows: [] as { weekday: number; startMinute: number; endMinute: number }[],
  accepting: true as boolean,
  appointments: [] as MobileAppointment[],
  pendingAppointments: null as Promise<MobileAppointment[]> | null,
  supervisedAppointments: [] as MobileAppointment[],
  historyItems: [] as MobileAppointmentHistory['items'],
  pendingHistory: null as Promise<MobileAppointmentHistory> | null,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  bookingError: null as null | { code: string; message: string; applied?: boolean },
  timezone: 'America/New_York' as string | null,
  refuseWindows: false,
  windowsFailure: null as { code: string; message: string; applied?: boolean } | null,
  refuseAccepting: false,
  acceptingFailure: null as { code: string; message: string; applied?: boolean } | null,
  proof: 'current' as 'current' | 'unavailable',
  stewards: [{ id: 'steward-fixture-1', name: 'Rae Fixture' }] as { id: string; name: string }[],
  language: 'en' as 'en' | 'es',
  chapterRoles: [] as string[],
  stewardFailures: 0,
  calendarReady: false,
  groupZones: null as unknown,
  // Ledger 1776: desk reads that fail, and a desk read that waits until released.
  deskFailures: 0,
  deskGate: null as Promise<void> | null,
  // Record 14771: the next cancel_appointment refusal, as the RPC raises it.
  cancelError: null as null | { code: string; message: string },
  // Who booked each appointment, as member_appointments.user_id holds it.
  owners: {} as Record<string, string>,
  ownIDsFailure: false,
  // Record 14901: holds cancel_appointment in flight until released.
  cancelGate: null as Promise<void> | null,
  // PR #17025: holds a booking before its client, or its answer, until released.
  clientGate: null as Promise<void> | null,
  bookingGate: null as Promise<void> | null,
  // Record 17146: each look for one booking, by its time, and a look held until released.
  looks: [] as string[],
  lookGate: null as Promise<void> | null,
  // Record 17221: the one time whose look fails.
  unreadAt: null as string | null,
  chapterID: 'chapter-fixture',
  // The dashboard is read again: nothing is confirmed until it is back.
  refreshing: false,
}));

function cancelAppointmentResult(args: Record<string, unknown>) {
  if (backend.cancelError) return { data: null, error: backend.cancelError };
  const target = backend.appointments.find((item) => item.id === args.p_id);
  if (!target || target.status !== 'confirmed') return { data: null, error: { code: '22023', message: 'appointment unavailable' } };
  target.status = 'cancelled';
  return { data: { id: target.id, status: 'cancelled' }, error: null };
}

function rpc(name: string, args: Record<string, unknown> = {}) {
  backend.calls.push({ name, args });
  if (name === 'set_appointment_windows') {
    if (backend.refuseWindows) return { data: null, error: { code: '42501', message: 'steward role required' } };
    const failure = backend.windowsFailure;
    if (!failure || failure.applied) backend.windows = (args.p_windows as Window[]).map((window) => ({ ...window }));
    if (failure) return { data: null, error: { code: failure.code, message: failure.message } };
    return { data: { windows: backend.windows.length }, error: null };
  }
  if (name === 'set_appointment_schedule') {
    if (backend.refuseAccepting) return { data: null, error: { code: '42501', message: 'settings changed' } };
    const failure = backend.acceptingFailure;
    if ((!failure || failure.applied) && typeof args.p_accepting === 'boolean') backend.accepting = args.p_accepting;
    if (failure) return { data: null, error: { code: failure.code, message: failure.message } };
    return { data: { accepting: backend.accepting }, error: null };
  }
  if (name === 'get_group_time_zones' && backend.groupZones) return { data: backend.groupZones, error: null };
  if (name === 'cancel_appointment') {
    return backend.cancelGate ? backend.cancelGate.then(() => cancelAppointmentResult(args)) : cancelAppointmentResult(args);
  }
  if (name === 'get_bookable_stewards') {
    if (backend.stewardFailures > 0) { backend.stewardFailures -= 1; return { data: null, error: { code: '08006', message: 'connection failure' } }; }
    return { data: backend.stewards, error: null };
  }
  if (name === 'get_appointment_slots') {
    return { data: { slots: [
      { startsAt: '2026-11-24T14:00:00Z', stewardCount: 1 },
      { startsAt: '2026-11-24T15:00:00Z', stewardCount: 1 },
      { startsAt: '2026-11-25T16:00:00Z', stewardCount: 1 },
    ] }, error: null };
  }
  if (name === 'book_appointment') {
    if (backend.bookingGate) return backend.bookingGate.then(() => ({ data: null, error: backend.bookingError }));
    const failure = backend.bookingError;
    if (failure && !failure.applied) return { data: null, error: { code: failure.code, message: failure.message } };
    const startsAt = String(args.p_starts_at);
    const id = `booked-${backend.appointments.length + 1}`;
    backend.owners[id] = 'member-a';
    backend.appointments.push({
      id,
      startsAt,
      endsAt: new Date(Date.parse(startsAt) + Number(args.p_duration) * 60_000).toISOString(),
      status: 'confirmed',
      appointmentType: String(args.p_type),
      reasonCategory: String(args.p_reason),
      stewardName: 'Rae Fixture',
    });
    return failure ? { data: null, error: { code: failure.code, message: failure.message } } : { data: { id: 'booked' }, error: null };
  }
  return { data: null, error: { code: 'PGRST202', message: `unexpected ${name}` } };
}

// Record 14771: the own-appointment read (member_appointments filtered to the
// caller's confirmed, not-yet-started bookings) that decides where Cancel shows.
function ownAppointmentRead() {
  const filters: Record<string, unknown> = {};
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => { filters[column] = value; return query; },
    gt: (column: string, value: unknown) => { filters[`${column}>`] = value; return query; },
    limit: async () => {
      if (filters.starts_at !== undefined) {
        backend.looks.push(new Date(String(filters.starts_at)).toISOString());
        if (backend.lookGate) await backend.lookGate;
      }
      if (backend.ownIDsFailure || (backend.unreadAt !== null && filters.starts_at !== undefined && backend.looks.at(-1) === backend.unreadAt)) return { data: null, error: { code: '08006', message: 'connection failure' } };
      const after = Date.parse(String(filters['starts_at>']));
      return { data: backend.appointments
        .filter((item) => backend.owners[item.id] === filters.user_id && item.status === filters.status
          && (filters.starts_at === undefined ? Date.parse(item.startsAt) > after : Date.parse(item.startsAt) === Date.parse(String(filters.starts_at))))
        .map((item) => ({ id: item.id, steward_id: 'steward-fixture-1', appointment_type: item.appointmentType, starts_at: item.startsAt, ends_at: item.endsAt })), error: null };
    },
  };
  return query;
}

// The history line's chevron (#12816) uses the icon set, which does not load under Node.
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }), useRouter: () => ({ push: () => {} }) }));
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ui', async () => (await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined) } }));
vi.mock('../services/nativeCalendarExport', () => ({
  calendarExportWasSaved: () => false,
  exportToDeviceCalendar: vi.fn(),
  isCalendarExportAvailable: () => backend.calendarReady,
}));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return {
    useApp: () => syncedApp({
      mode: 'authenticated',
      dashboard: { member: { chapterID: backend.chapterID, language: backend.language } },
      ...(backend.refreshing ? { resumeDraftReads: { dashboard: false, memberships: false, staff: false } } : {}),
      authorizedRoles: backend.chapterRoles,
      chapterRoles: backend.chapterRoles,
      organizationRoles: [],
      captureAuthenticatedSessionGuard: () => () => true,
      sampleHat: null,
      liveSampleBackend: false,
      session: { user: { id: 'member-a' }, ...(backend.groupZones ? { access_token: 'fixture' } : {}) },
      organizationID: 'org-a',
    }),
  };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => {
    const writer = stubSessionWriter(() => ({ rpc: async (name: string, args?: Record<string, unknown>) => rpc(name, args) }), session?.user?.id ?? 'member-a');
    return { ...writer, client: async () => { await backend.clientGate; return writer.client(); }, check: async () => backend.proof };
  },
  getSupabaseClient: () => ({ rpc: async (name: string, args?: Record<string, unknown>) => rpc(name, args), from: () => ownAppointmentRead() }),
  createCapturedSessionRpcClient: () => ({ rpc: async (name: string, args?: Record<string, unknown>) => (backend.groupZones ? rpc(name, args) : { data: { released: false }, error: null }) }),
  loadMobileAppointments: async () => backend.pendingAppointments ?? backend.appointments.map((item) => ({ ...item })),
  loadMobileSupervisedAppointments: async () => backend.supervisedAppointments,
  loadMobileAppointmentHistory: async () => backend.pendingHistory ?? { appointment: null, items: backend.historyItems, nextBefore: null, nextBeforeID: null },
  prepareAuthorizedAppointmentCalendarExport: vi.fn(),
}));
// The steward desk read returns what set_appointment_windows stored, as
// get_steward_appointments does.
vi.mock('../services/livedIn', () => ({
  loadMobileStewardAppointmentsDesk: async () => {
    if (backend.deskGate) await backend.deskGate;
    if (backend.deskFailures > 0) { backend.deskFailures -= 1; throw new TypeError('Network request failed'); }
    return {
      upcoming: [], recent: [], outcomes: { completed30d: null, noShows30d: null }, connections: [],
      availability: {
        timezone: backend.timezone, accepting: backend.accepting, minNoticeMinutes: 240, blackouts: [],
        windows: backend.windows.map((window, index) => ({ id: `window-${index}`, ...window })),
      },
    };
  },
}));

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

function text(view: Rendered): string {
  return view.container.textContent ?? '';
}

let view: Rendered | null = null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-17T17:00:00Z'));
  backend.windows = [];
  backend.accepting = true;
  backend.appointments = [];
  backend.pendingAppointments = null;
  backend.supervisedAppointments = [];
  backend.historyItems = [];
  backend.pendingHistory = null;
  backend.calls = [];
  backend.bookingError = null;
  backend.timezone = 'America/New_York';
  backend.refuseWindows = false;
  backend.windowsFailure = null;
  backend.refuseAccepting = false;
  backend.acceptingFailure = null;
  backend.proof = 'current';
  backend.stewards = [{ id: 'steward-fixture-1', name: 'Rae Fixture' }];
  backend.language = 'en';
  backend.chapterRoles = [];
  backend.stewardFailures = 0;
  backend.calendarReady = false;
  backend.groupZones = null;
  backend.deskFailures = 0;
  backend.deskGate = null;
  backend.cancelError = null;
  backend.owners = {};
  backend.ownIDsFailure = false;
  backend.cancelGate = null;
  backend.clientGate = null;
  backend.bookingGate = null;
  backend.looks = [];
  backend.lookGate = null;
  backend.unreadAt = null;
  backend.chapterID = 'chapter-fixture';
  backend.refreshing = false;
});

afterEach(async () => {
  await view?.unmount();
  view = null;
  clearHeldDrafts();
  setPlatform('ios');
  vi.useRealTimers();
});

// What is said aloud, in order.
const said = vi.hoisted(() => [] as string[]);
vi.mock('../lib/useAlertAnnouncement', async () => {
  const { useEffect } = await import('react');
  return { useAlertAnnouncement: (message: string | null | undefined, attempt?: unknown) => { useEffect(() => { if (message) said.push(message); }, [message, attempt]); } };
});

async function open(): Promise<Rendered> {
  view = await render(<LiveAppointmentsFeature />);
  await settle();
  return view;
}

async function bookOneTime(screen: Rendered, labels: { book: string; type: string; time: string; place: string; confirm: string }) {
  await press(getExposed(screen.container, labels.book));
  await settle();
  await press(getExposed(screen.container, labels.type));
  await settle();
  await press(getExposed(screen.container, labels.time));
  await type(getExposed(screen.container, labels.place), 'Union hall');
  await press(getExposed(screen.container, labels.confirm));
  await settle();
}

describe.each<'ios' | 'android'>(['ios', 'android'])('one-on-one booking with the keyboard open on %s', (platform) => {
  it.each<['en' | 'es', string]>([['en', '9:00 AM ET'], ['es', '9:00 a. m. ET']])(
    'keeps Confirm booking and feedback beside the focused location in %s',
    async (language, slotLabel) => {
      setPlatform(platform);
      backend.language = language;
      const t = nativeUiText(language);
      const { container } = await open();
      await press(getExposed(container, t('Book a time')));
      await press(getExposed(container, t('Office hours')));
      await settle();
      await press(getExposed(container, slotLabel));
      const location = getExposed(container, t('Location, room, or meeting link'));
      const confirmLabel = t('Confirm booking');
      resetKeyboardReveal();
      await focusField(location);
      expect(lastRevealedBlock().contains(getExposed(container, confirmLabel))).toBe(true);
      await liftLeavesCovered();

      const dock = keyboardActionDock(container);
      expect(dock).not.toBeNull();
      expect(exposedNames(container).filter((name) => name === confirmLabel)).toEqual([confirmLabel]);
      await press(getExposed(dock!, confirmLabel));
      expect(dock?.textContent).toContain(t('Add where the one-on-one will happen.'));
      expect(backend.calls.filter(({ name }) => name === 'book_appointment')).toHaveLength(0);

      await type(location, 'Room 204');
      backend.bookingError = { code: '42501', message: 'permission denied for function book_appointment' };
      await press(getExposed(dock!, confirmLabel));
      expect(dock?.textContent).toContain(t('The booking could not be saved. Try again.'));
      expect(backend.calls.filter(({ name }) => name === 'book_appointment')).toHaveLength(1);
      expect(location).toHaveProperty('value', 'Room 204');
    },
  );
});

it.each<{ language: 'en' | 'es'; role: 'member' | 'coordinator'; notice: string }>([
  { language: 'en', role: 'member', notice: 'Shows up to 100 one-on-ones with the latest scheduled dates.' },
  { language: 'es', role: 'member', notice: 'Se muestran hasta 100 reuniones individuales con las fechas programadas más recientes.' },
  { language: 'en', role: 'coordinator', notice: 'Shows up to 50 one-on-ones with the latest scheduled dates.' },
  { language: 'es', role: 'coordinator', notice: 'Se muestran hasta 50 reuniones individuales con las fechas programadas más recientes.' },
])('states the one-on-one list limit for a $role in $language', async ({ language, role, notice }) => {
  backend.language = language;
  backend.chapterRoles = [role];

  expect(text(await open())).toContain(notice);
});

it.each([
  { role: 'member', intro: 'Tus reuniones individuales próximas y pasadas.' },
  { role: 'coordinator', intro: 'Las reuniones individuales próximas y pasadas de la campaña.' },
])('uses Spanish for the one-on-one list shown to a $role', async ({ role, intro }) => {
  backend.language = 'es';
  backend.chapterRoles = [role];
  const items: MobileAppointment[] = [
    { id: 'upcoming', appointmentType: 'office_hours', reasonCategory: 'scheduling', status: 'confirmed', startsAt: '2026-11-24T14:00:00Z', endsAt: '2026-11-24T14:30:00Z' },
    { id: 'closed', appointmentType: 'office_hours', reasonCategory: 'scheduling', status: 'cancelled', startsAt: '2026-11-24T15:00:00Z', endsAt: '2026-11-24T15:30:00Z' },
  ];
  backend.appointments = items;
  backend.supervisedAppointments = items;

  const screen = await open();
  expect.soft(text(screen)).toContain(intro);
  expect.soft(text(screen)).toContain('El calendario nunca muestra por qué un horario no está disponible.');
  expect.soft(exposedNames(screen.container)).toContain('Próximas');
  expect(exposedNames(screen.container)).toContain('Pasadas y cerradas');
});

it('reports a one-on-one load failure and retries in Spanish', async () => {
  backend.language = 'es';
  let fail: (error: Error) => void = () => { throw new Error('The one-on-one list has not started loading'); };
  backend.pendingAppointments = new Promise((_resolve, reject) => { fail = reject; });
  const screen = await open();
  await act(async () => { fail(new Error('fixture read failed')); });
  expect.soft(text(screen)).toContain('No se pudieron actualizar las reuniones individuales.');
  expect.soft(text(screen)).not.toContain('Cargando reuniones individuales');
  expect.soft(text(screen)).not.toContain('No hay reuniones individuales');

  backend.pendingAppointments = null;
  await press(getExposed(screen.container, 'Reintentar'));
  await settle();
  expect(text(screen)).toContain('No hay reuniones individuales');
  expect(text(screen)).not.toContain('No se pudieron actualizar las reuniones individuales.');
});

it.each<{ language: 'en' | 'es'; loading: string[]; empty: string[]; expanded: string[] }>([
  {
    language: 'en',
    loading: ['Loading one-on-ones', 'Loading your one-on-ones.'],
    empty: ['No one-on-ones', 'Booked meetings will appear here.'],
    expanded: ['planned', 'Multi-attendee scheduling and additional meeting formats are not active. Current participant one-on-ones and their audit history remain available here.'],
  },
  {
    language: 'es',
    loading: ['Cargando reuniones individuales', 'Estamos cargando tus reuniones individuales.'],
    empty: ['No hay reuniones individuales', 'Aquí aparecerán las reuniones reservadas.'],
    expanded: ['planificado', 'La programación con varios asistentes y los formatos de reunión adicionales aún no están disponibles. Las reuniones individuales actuales de los participantes y su historial de auditoría siguen disponibles aquí.'],
  },
])('shows one-on-one loading, empty, and expanded booking copy in $language', async ({ language, loading, empty, expanded }) => {
  backend.language = language;
  let finishLoading: (appointments: MobileAppointment[]) => void = () => {};
  backend.pendingAppointments = new Promise((resolve) => { finishLoading = resolve; });

  const screen = await open();
  const pendingCopy = text(screen);
  await act(async () => { finishLoading([]); });
  const settledCopy = text(screen);

  for (const line of loading) {
    expect.soft(pendingCopy).toContain(line);
    expect.soft(settledCopy).not.toContain(line);
  }
  for (const line of empty) expect.soft(settledCopy).toContain(line);
  for (const line of expanded) expect.soft(settledCopy).toContain(line);
});

it.each<{ language: 'en' | 'es'; upcoming: [string, string]; past: [string, string]; unavailable: [string, string] }>([
  { language: 'en', upcoming: ['Office hours', 'Scheduling'], past: ['Contract questions', 'Benefits'], unavailable: ['One-on-one type unavailable', 'One-on-one reason unavailable'] },
  { language: 'es', upcoming: ['Horas de oficina', 'Horarios'], past: ['Preguntas del contrato', 'Beneficios'], unavailable: ['Tipo de reunión individual no disponible', 'Motivo de la reunión individual no disponible'] },
])('shows and speaks worker one-on-one topics in $language', async ({ language, upcoming, past, unavailable }) => {
  backend.language = language;
  backend.appointments = [
    { id: 'upcoming', appointmentType: 'office_hours', reasonCategory: 'scheduling', status: 'confirmed', startsAt: '2026-11-24T14:00:00Z', endsAt: '2026-11-24T14:30:00Z' },
    { id: 'past', appointmentType: 'contract_questions', reasonCategory: 'benefits', status: 'completed', startsAt: '2026-11-10T15:00:00Z', endsAt: '2026-11-10T15:30:00Z' },
    { id: 'unknown', appointmentType: 'future_type', reasonCategory: 'future_reason', status: 'cancelled', startsAt: '2026-11-09T15:00:00Z', endsAt: '2026-11-09T15:30:00Z' },
  ];
  const screen = await open();
  const hint = nativeUiText(language)('Opens the one-on-one history');
  const cards = Array.from(screen.container.querySelectorAll(`[aria-description="${hint}"]`));
  expect(cards).toHaveLength(3);
  expect(cards.map((card) => card.getAttribute('aria-label')?.split(', ').filter((_, index, parts) => index === 0 || index === parts.length - 1)))
    .toEqual([upcoming, past, unavailable]);
  for (const [index, [typeLabel, reasonLabel]] of [upcoming, past, unavailable].entries()) {
    expect(cards[index]?.textContent).toContain(typeLabel);
    expect(cards[index]?.textContent).toContain(reasonLabel);
  }
});

it.each<{ language: 'en' | 'es'; typeLabel: string; statuses: string[]; cue: string; hint: string }>([
  { language: 'en', typeLabel: 'Office hours', statuses: ['Confirmed', 'Cancelled', 'Completed', 'No-show'], cue: 'View history', hint: 'Opens the one-on-one history' },
  { language: 'es', typeLabel: 'Horas de oficina', statuses: ['Confirmada', 'Cancelada', 'Completada', 'No asistió'], cue: 'Ver historial', hint: 'Abre el historial de la reunión individual' },
])('shows and speaks every one-on-one status in $language', async ({ language, typeLabel, statuses, cue, hint }) => {
  backend.language = language;
  const storedStatuses: MobileAppointment['status'][] = ['confirmed', 'cancelled', 'completed', 'no_show'];
  backend.appointments = storedStatuses.map((status) => ({
    id: status, appointmentType: 'office_hours', status, reasonCategory: 'general',
    startsAt: '2026-11-24T14:00:00Z', endsAt: '2026-11-24T14:30:00Z',
  }));
  const screen = await open();
  const cards = Array.from(screen.container.querySelectorAll('[aria-description]'))
    .filter((card) => card.getAttribute('aria-label')?.startsWith(`${typeLabel},`));
  expect(cards.map((card) => card.getAttribute('aria-label')?.split(', ')[1])).toEqual(statuses);
  expect(cards.map((card) => card.getAttribute('aria-description'))).toEqual(statuses.map(() => hint));
  for (const [index, status] of statuses.entries()) {
    expect(cards[index]?.textContent).toContain(status);
    expect(cards[index]?.textContent).toContain(cue);
  }
});

it.each<{ language: 'en' | 'es'; type: string; fallbacks: string; booking: string; calendar: string }>([
  { language: 'en', type: 'Contract questions', fallbacks: 'Worker · Campaign committee', booking: 'Expanded booking', calendar: 'Add to calendar' },
  { language: 'es', type: 'Preguntas del contrato', fallbacks: 'Trabajador · Comité de la campaña', booking: 'Reservas ampliadas', calendar: 'Añadir al calendario' },
])('shows and speaks the supervising one-on-one labels in $language', async ({ language, type, fallbacks, booking, calendar }) => {
  backend.language = language;
  backend.chapterRoles = ['coordinator'];
  backend.calendarReady = true;
  const bookingRow = {
    id: 'unknown-names', appointmentType: 'contract_questions', status: 'confirmed',
    startsAt: '2026-11-24T14:00:00Z', endsAt: '2026-11-24T14:30:00Z',
  } satisfies MobileAppointment;
  backend.supervisedAppointments = [
    bookingRow,
    { ...bookingRow, id: 'known-names', status: 'completed', memberName: 'Rae Fixture', stewardName: 'Sam Fixture' },
  ];

  const screen = await open();
  const hint = nativeUiText(language)('Opens the one-on-one history');
  const cards = Array.from(screen.container.querySelectorAll(`[aria-description="${hint}"]`));
  expect(cards).toHaveLength(2);
  expect(cards.map((card) => card.getAttribute('aria-label')?.split(', ')[0])).toEqual([type, type]);
  expect(cards[0]?.textContent).toContain(type);
  expect(cards[0]?.textContent).toContain(fallbacks);
  expect(cards[0]?.getAttribute('aria-label')).toContain(fallbacks);
  expect(cards[1]?.textContent).toContain('Rae Fixture · Sam Fixture');
  expect(text(screen)).toContain(booking);
  getExposed(screen.container, calendar);
});

describe('a committee member sets booking hours from One-on-ones', () => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps partial failure and refresh information when Auth is unavailable (%s)', async (language) => {
    backend.language = language;
    backend.chapterRoles = ['steward'];
    backend.refuseAccepting = true;
    backend.proof = 'unavailable';
    const t = nativeUiText(language);
    const screen = await open();
    await press(getExposed(screen.container, t('Set booking hours')));
    await press(getExposed(screen.container, t('Add hours')));
    await press(getExposed(screen.container, t('Workers can book time with me')));
    await press(getExposed(screen.container, t('Save hours')));
    await settle();
    expect(backend.windows).toHaveLength(1);
    expect(backend.accepting).toBe(true);
    expect(text(screen)).toContain(t('Your hours were saved, but taking bookings could not be changed. Try again.'));
    expect(text(screen)).toContain(t('Refresh to see your saved hours.'));
    expect(getExposed(screen.container, t('Refresh'))).toBeTruthy();
  });
  describe.each<'en' | 'es'>(['en', 'es'])('booking hours save feedback in %s', (language: 'en' | 'es') => {
    const copy = {
      en: {
        unconfirmed: "We couldn't confirm your booking hours were saved. Check your saved hours before trying again.",
        signIn: 'Booking hours were not saved. Verify your sign-in and try again.',
        invalid: 'Booking hours were not saved. Check the weekly windows and try again.',
      },
      es: {
        unconfirmed: 'No pudimos confirmar que se guardó tu horario de reuniones individuales. Revisa el horario guardado antes de volver a intentarlo.',
        signIn: 'No se guardó el horario de reuniones individuales. Verifica tu inicio de sesión y vuelve a intentarlo.',
        invalid: 'No se guardó el horario de reuniones individuales. Revisa los horarios semanales y vuelve a intentarlo.',
      },
    }[language];
    it.each<[string, NonNullable<typeof backend.windowsFailure>, keyof typeof copy]>([
      ['a lost reply after saving', { code: '', message: 'TypeError: Network request failed', applied: true }, 'unconfirmed'],
      ['a rate limit', { code: '', message: 'Too many requests' }, 'unconfirmed'],
      ['a server fault', { code: '', message: 'Upstream unavailable' }, 'unconfirmed'],
      ['an unfinished sign-in', { code: '42501', message: 'authentication required' }, 'signIn'],
      ['a windows validation refusal', { code: '22023', message: 'windows on the same day must not overlap' }, 'invalid'],
    ])('reports %s and keeps the weekly window ready to edit', async (_scenario, error, kind) => {
      backend.language = language;
      backend.chapterRoles = ['steward'];
      backend.windowsFailure = error;
      const t = nativeUiText(language);
      const screen = await open();
      await press(getExposed(screen.container, t('Set booking hours')));
      await press(getExposed(screen.container, t('Add hours')));
      await press(getExposed(screen.container, t('Save hours')));
      await settle();

      expect(text(screen)).toContain(copy[kind]);
      expect(text(screen)).not.toContain(t('Booking hours saved.'));
      expect(backend.windows).toHaveLength(error.applied ? 1 : 0);
      expect(backend.calls.filter((call) => call.name === 'set_appointment_windows')).toHaveLength(1);
      getExposed(screen.container, t('Save hours'));
      getExposed(screen.container, `${t('End later')}: ${t('Monday')} ${language === 'es' ? '9:00 a. m.–12:00 p. m.' : '9:00 AM–12:00 PM'}`);
    });
  });

  it('adds and changes a weekly window, saves it, and sees it again after reopening', async () => {
    backend.chapterRoles = ['steward'];
    let screen = await open();
    expect(text(screen)).toContain('No weekly hours yet');

    await press(getExposed(screen.container, 'Set booking hours'));
    await press(getExposed(screen.container, 'Add hours'));
    await press(getExposed(screen.container, 'End later: Monday 9:00 AM–12:00 PM'));
    await press(getExposed(screen.container, 'Later day: Monday 9:00 AM–12:15 PM'));
    await press(getExposed(screen.container, 'Save hours'));
    await settle();

    const saves = backend.calls.filter((call) => call.name === 'set_appointment_windows');
    expect(saves).toHaveLength(1);
    expect(saves[0]!.args).toEqual({ p_windows: [{ weekday: 2, startMinute: 540, endMinute: 735 }] });
    // Taking bookings did not change, so the schedule is left alone.
    expect(backend.calls.some((call) => call.name === 'set_appointment_schedule')).toBe(false);
    expect(text(screen)).toContain('Booking hours saved.');
    expect(text(screen)).toContain('Tuesday · 9:00 AM–12:15 PM');

    await screen.unmount();
    view = null;
    screen = await open();
    expect(text(screen)).toContain('Tuesday · 9:00 AM–12:15 PM');
    expect(text(screen)).not.toContain('No weekly hours yet');
  });

  describe.each<'en' | 'es'>(['en', 'es'])('booking switch failure in %s', (language: 'en' | 'es') => {
    const copy = {
      en: {
        unconfirmed: "Your hours were saved, but we couldn't confirm the booking setting. Check the saved setting before trying again.",
        signIn: 'Your hours were saved, but the booking setting did not change. Verify your sign-in and try again.',
        role: 'Your hours were saved, but changing the booking setting requires a committee member account.',
        zone: 'Your hours were saved, but the booking setting did not change because the schedule time zone was not recognized.',
      },
      es: {
        unconfirmed: 'Se guardó tu horario, pero no pudimos confirmar la opción de aceptar reuniones individuales. Revisa la opción guardada antes de volver a intentarlo.',
        signIn: 'Se guardó tu horario, pero no cambió la opción de aceptar reuniones individuales. Verifica tu inicio de sesión y vuelve a intentarlo.',
        role: 'Se guardó tu horario, pero necesitas una cuenta de miembro del comité para cambiar la opción de aceptar reservas.',
        zone: 'Se guardó tu horario, pero no cambió la opción de aceptar reuniones individuales porque no se reconoció la zona horaria de tu agenda.',
      },
    }[language];
    it.each<[string, NonNullable<typeof backend.acceptingFailure>, keyof typeof copy]>([
      ['a lost reply after changing the setting', { code: '', message: 'TypeError: Network request failed', applied: true }, 'unconfirmed'],
      ['a rate limit', { code: '', message: 'Too many requests' }, 'unconfirmed'],
      ['a gateway fault', { code: '', message: 'Upstream unavailable' }, 'unconfirmed'],
      ['an authentication refusal', { code: '42501', message: 'authentication required' }, 'signIn'],
      ['a committee role refusal', { code: '42501', message: 'steward role required' }, 'role'],
      ['an unrecognized schedule time zone', { code: '22023', message: 'unknown timezone' }, 'zone'],
    ])('reports %s alongside the saved hours and editable draft', async (_scenario, failure, kind) => {
      backend.language = language;
      backend.chapterRoles = ['steward'];
      backend.acceptingFailure = failure;
      const t = nativeUiText(language);
      const screen = await open();
      await press(getExposed(screen.container, t('Set booking hours')));
      await press(getExposed(screen.container, t('Add hours')));
      await press(getExposed(screen.container, t('Workers can book time with me')));
      await press(getExposed(screen.container, t('Save hours')));
      await settle();

      expect(text(screen)).toContain(copy[kind]);
      expect(backend.windows).toHaveLength(1);
      expect(backend.accepting).toBe(!failure.applied);
      expect(backend.calls.filter((call) => call.name === 'set_appointment_windows' || call.name === 'set_appointment_schedule').map((call) => call.name))
        .toEqual(['set_appointment_windows', 'set_appointment_schedule']);
      getExposed(screen.container, t('Save hours'));
      getExposed(screen.container, `${t('End later')}: ${t('Monday')} ${language === 'es' ? '9:00 a. m.–12:00 p. m.' : '9:00 AM–12:00 PM'}`);
    });
  });

  it('pauses bookings through the schedule RPC without sending any other schedule field', async () => {
    backend.chapterRoles = ['steward'];
    backend.windows = [{ weekday: 1, startMinute: 540, endMinute: 720 }];
    const screen = await open();
    await press(getExposed(screen.container, 'Set booking hours'));
    await press(getExposed(screen.container, 'Workers can book time with me'));
    await press(getExposed(screen.container, 'Save hours'));
    await settle();
    expect(backend.calls.find((call) => call.name === 'set_appointment_schedule')?.args).toEqual({
      p_timezone: null, p_min_notice_minutes: null, p_buffer_before_minutes: null,
      p_buffer_after_minutes: null, p_max_per_day: null, p_accepting: false,
    });
    expect(text(screen)).toContain('Paused');
  });

  it('refuses overlapping hours on the phone before anything is sent', async () => {
    backend.chapterRoles = ['steward'];
    backend.windows = [{ weekday: 1, startMinute: 540, endMinute: 720 }];
    const screen = await open();
    await press(getExposed(screen.container, 'Set booking hours'));
    await press(getExposed(screen.container, 'Add hours'));
    await press(getExposed(screen.container, 'Earlier day: Tuesday 9:00 AM–12:00 PM'));
    await press(getExposed(screen.container, 'Save hours'));
    await settle();
    expect(text(screen)).toContain('Hours on the same day must not overlap.');
    expect(backend.calls.some((call) => call.name === 'set_appointment_windows')).toBe(false);
  });
});

describe('a worker books time with a committee member from One-on-ones', () => {
  it('picks a time next week, books it, and sees the booked row in the list', async () => {
    const screen = await open();
    expect(exposedNames(screen.container)).not.toContain('Set booking hours');
    expect(text(screen)).toContain('No one-on-ones');

    await press(getExposed(screen.container, 'Book a time'));
    await settle();
    await press(getExposed(screen.container, 'Office hours'));
    await settle();

    const span = slotSearchSpan(new Date(), 'America/New_York');
    const search = backend.calls.find((call) => call.name === 'get_appointment_slots');
    expect(search?.args).toEqual({ p_type: 'office_hours', p_duration: 30, p_from: span.from, p_to: span.to, p_steward: null });

    await press(getExposed(screen.container, 'Tue, Nov 24'));
    await press(getExposed(screen.container, '10:00 AM ET'));
    await type(getExposed(screen.container, 'Location, room, or meeting link'), 'Union hall, Room 2');
    await press(getExposed(screen.container, 'Confirm booking'));
    await settle();

    expect(backend.calls.find((call) => call.name === 'book_appointment')?.args).toEqual({
      p_type: 'office_hours', p_duration: 30, p_starts_at: '2026-11-24T15:00:00Z',
      p_place: 'Union hall, Room 2', p_steward: null, p_reason: 'general',
    });
    expect(backend.appointments).toHaveLength(1);
    expect(text(screen)).toContain('Booked. Your one-on-one is in the list below.');
    expect(text(screen)).toContain('Upcoming');
    expect(text(screen)).toContain('Office hours');
    expect(text(screen)).not.toContain('No one-on-ones');
  });

  it.each([
    ['en', 'Tue, Nov 24, 2026, 10:00 – 10:30 AM ET'],
    ['es', 'mar, 24 nov 2026, 10:00 – 10:30 a. m. ET'],
  ])('shows and speaks the full one-on-one range in %s', async (language, label) => {
    backend.language = language === 'es' ? 'es' : 'en';
    backend.appointments = [{
      id: 'range-fixture', startsAt: '2026-11-24T15:00:00Z', endsAt: '2026-11-24T15:30:00Z',
      status: 'confirmed', appointmentType: 'office_hours', reasonCategory: 'general',
    }];
    const screen = await open();
    const t = nativeUiText(backend.language);

    // #14914: the painted range keeps each time and its zone on one line; the
    // spoken name is the plain range.
    expect(text(screen)).toContain(wrapMeta(label));
    expect(exposedNames(screen.container)).toContain(`${t('Office hours')}, ${t('Confirmed')}, ${label}, ${t('General')}`);
  });

  it('books with a named committee member', async () => {
    const screen = await open();
    await press(getExposed(screen.container, 'Book a time'));
    await settle();
    await press(getExposed(screen.container, 'Contract questions'));
    await press(getExposed(screen.container, '45 min'));
    await press(getExposed(screen.container, 'Rae Fixture'));
    await settle();
    expect(backend.calls.filter((call) => call.name === 'get_appointment_slots').at(-1)?.args).toMatchObject({ p_type: 'contract_questions', p_duration: 45, p_steward: 'steward-fixture-1' });
    await press(getExposed(screen.container, '9:00 AM ET'));
    await type(getExposed(screen.container, 'Location, room, or meeting link'), 'Break room');
    await press(getExposed(screen.container, 'Confirm booking'));
    await settle();
    expect(backend.calls.find((call) => call.name === 'book_appointment')?.args).toMatchObject({ p_steward: 'steward-fixture-1', p_duration: 45, p_starts_at: '2026-11-24T14:00:00Z' });
  });

  it('needs a place before it books', async () => {
    const screen = await open();
    await press(getExposed(screen.container, 'Book a time'));
    await settle();
    await press(getExposed(screen.container, 'Onboarding'));
    await settle();
    await press(getExposed(screen.container, '9:00 AM ET'));
    await press(getExposed(screen.container, 'Confirm booking'));
    await settle();
    expect(text(screen)).toContain('Add where the one-on-one will happen.');
    expect(backend.calls.some((call) => call.name === 'book_appointment')).toBe(false);
  });

  it('reads the open times again when the server refuses the booking', async () => {
    // The server's own refusal when the time went while the member chose it.
    backend.bookingError = { code: '22023', message: 'that time is no longer available' };
    const screen = await open();
    await press(getExposed(screen.container, 'Book a time'));
    await settle();
    await press(getExposed(screen.container, 'Office hours'));
    await settle();
    await press(getExposed(screen.container, '9:00 AM ET'));
    await type(getExposed(screen.container, 'Location, room, or meeting link'), 'Union hall');
    await press(getExposed(screen.container, 'Confirm booking'));
    await settle();
    expect(text(screen)).toContain('That time could not be booked.');
    expect(backend.calls.filter((call) => call.name === 'get_appointment_slots')).toHaveLength(2);
    expect(backend.appointments).toHaveLength(0);
  });

  it('speaks Spanish when the worker reads the app in Spanish', async () => {
    backend.language = 'es';
    const screen = await open();
    await press(getExposed(screen.container, 'Reservar una hora'));
    await settle();
    expect(exposedNames(screen.container)).toContain('Horas de oficina');
    expect(exposedNames(screen.container)).toContain('Orientación');
    expect(text(screen)).toContain('¿De qué se trata?');
  });
});

describe('the two cards on their own', () => {
  const english = nativeUiText('en');

  it('says plainly when the server refuses the hours for this account, and keeps the saved hours', async () => {
    backend.refuseWindows = true;
    backend.windows = [{ weekday: 4, startMinute: 600, endMinute: 660 }];
    view = await render(<AppointmentHoursCard t={english} />);
    await settle();
    await press(getExposed(view.container, 'Set booking hours'));
    await press(getExposed(view.container, 'Remove these hours: Thursday 10:00 AM–11:00 AM'));
    await press(getExposed(view.container, 'Save hours'));
    await settle();
    expect(text(view)).toContain('This account cannot set booking hours.');
    expect(backend.windows).toEqual([{ weekday: 4, startMinute: 600, endMinute: 660 }]);
  });

  // #9446: the search, the days and the times are on the worker's own group clock.
  it.each<['en' | 'es', string, RegExp, string]>([
    ['en', 'Wed, Nov 25', /^12:00 AM (?:GMT\+9|JST|Japan Time)$/, 'Pick a time'],
    ['es', 'mié, 25 nov', /^12:00 a\. m\. (?:GMT\+9|JST|Japan Time)$/, 'Elige una hora'],
  ])('offers open times on the group clock, not the phone’s, in %s', async (language, day, time, heading) => {
    backend.language = language;
    backend.groupZones = { released: true, personTimeZone: 'Asia/Tokyo', organization: { timeZone: 'Asia/Tokyo', confirmed: true }, chapters: [], units: [] };
    const t = nativeUiText(language);
    view = await render(<AppointmentBookingCard t={t} locale={language === 'es' ? 'es-US' : 'en-US'} onBooked={vi.fn()} />);
    await settle();
    await press(getExposed(view.container, t('Book a time')));
    await settle();
    await press(getExposed(view.container, t('Office hours')));
    await settle();
    const span = slotSearchSpan(new Date(), 'Asia/Tokyo');
    expect(backend.calls.filter((call) => call.name === 'get_appointment_slots').at(-1)?.args).toMatchObject({ p_from: span.from, p_to: span.to });
    await press(getExposed(view.container, day));
    expect(exposedNames(view.container).some((name) => time.test(name))).toBe(true);
    expect(text(view)).toContain(heading);
    expect(text(view)).not.toContain('ET');
  });

  // #9446 and record 16114: the message about a booking whose answer was lost names its time on the same clock.
  it.each<['en' | 'es', RegExp, string]>([
    ['en', /^12:00 AM (?:GMT\+9|JST|Japan Time)$/, 'Wed, Nov 25, 2026, 12:00 – 12:30 AM'],
    ['es', /^12:00 a\. m\. (?:GMT\+9|JST|Japan Time)$/, 'mié, 25 nov 2026, 12:00 – 12:30 a. m.'],
  ])('names a booking whose answer was lost on the group clock in %s', async (language, time, when) => {
    backend.language = language;
    backend.groupZones = { released: true, personTimeZone: 'Asia/Tokyo', organization: { timeZone: 'Asia/Tokyo', confirmed: true }, chapters: [], units: [] };
    backend.bookingError = { code: '', message: 'TypeError: Network request failed', applied: true };
    const t = nativeUiText(language);
    view = await render(<AppointmentBookingCard t={t} locale={language === 'es' ? 'es-US' : 'en-US'} onBooked={vi.fn()} />);
    await settle();
    await press(getExposed(view.container, t('Book a time')));
    await settle();
    await press(getExposed(view.container, t('Office hours')));
    await settle();
    await press(getExposed(view.container, language === 'es' ? 'mié, 25 nov' : 'Wed, Nov 25'));
    await press(getExposed(view.container, exposedNames(view.container).find((name) => time.test(name)) ?? 'no such time'));
    await type(getExposed(view.container, t('Location, room, or meeting link')), 'Union hall');
    await press(getExposed(view.container, t('Confirm booking')));
    await settle();
    expect(text(view).replace(/[\u00a0\u2009\u202f]/gu, ' ')).toContain(when);
    expect(text(view)).not.toContain('ET');
  });

  it('tells a worker when no committee member takes one-on-ones and asks for no open times', async () => {
    backend.stewards = [];
    const onBooked = vi.fn();
    view = await render(<AppointmentBookingCard t={english} locale="en-US" onBooked={onBooked} />);
    await press(getExposed(view.container, 'Book a time'));
    await settle();
    await press(getExposed(view.container, 'Office hours'));
    await settle();
    expect(text(view)).toContain('No committee members are taking one-on-ones right now.');
    expect(backend.calls.some((call) => call.name === 'get_appointment_slots')).toBe(false);
    expect(onBooked).not.toHaveBeenCalled();
  });
});

// BUG-UG-LOADING-NEVER-ENDS-AND-NO-RETRY-20261122: a
// steward list that failed to load used to offer no way to try again short of
// closing the form and opening it again.
describe('the committee member list retries in place', () => {
  it.each<'en' | 'es'>(['en', 'es'])('says the committee members did not load and reads them again from Try again (%s)', async (language) => {
    backend.language = language;
    backend.stewardFailures = 1;
    const t = nativeUiText(language);
    view = await render(<AppointmentBookingCard t={t} locale={language === 'es' ? 'es-US' : 'en-US'} onBooked={vi.fn()} />);
    await press(getExposed(view.container, t('Book a time')));
    await settle();
    expect(text(view)).toContain(t('Committee members could not be read. Try again.'));
    expect(text(view)).not.toContain(t('No committee members are taking one-on-ones right now.'));
    await press(getExposed(view.container, t('Try again')));
    await settle();
    expect(backend.calls.filter((call) => call.name === 'get_bookable_stewards')).toHaveLength(2);
    expect(text(view)).not.toContain(t('Committee members could not be read. Try again.'));
    expect(exposedNames(view.container)).toContain('Rae Fixture');
    expect(exposedNames(view.container)).not.toContain(t('Try again'));
  });
});

// (both introduced by this change).
describe('repairs', () => {
  it.each<{ language: 'en' | 'es'; book: string; refresh: string; time: string }>([
    { language: 'en', book: 'Book a time', refresh: 'Refresh', time: '9:00 AM ET' },
    { language: 'es', book: 'Reservar una hora', refresh: 'Actualizar', time: '9:00 a. m. ET' },
  ])('shows busy booking-summary controls until the one-on-one list refresh finishes ($language)', async ({ language, book, refresh, time }) => {
    const t = nativeUiText(language);
    let finishRefresh!: (result: boolean) => void;
    const pendingRefresh = new Promise<boolean>((resolve) => { finishRefresh = resolve; });
    const onBooked = vi.fn(() => pendingRefresh);
    view = await render(<AppointmentBookingCard t={t} locale={language === 'es' ? 'es-US' : 'en-US'} onBooked={onBooked} />);

    const screen = view;
    await bookOneTime(screen, { book, type: t('Office hours'), time, place: t('Location, room, or meeting link'), confirm: t('Confirm booking') });

    expect(onBooked).toHaveBeenCalledOnce();
    for (const name of [refresh, book]) {
      const button = getExposed(screen.container, name);
      expect(button.getAttribute('aria-busy')).toBe('true');
      expect(button.getAttribute('aria-disabled')).toBe('true');
    }

    await act(async () => { finishRefresh(false); });
    for (const name of [refresh, book]) {
      const button = getExposed(screen.container, name);
      expect(button.getAttribute('aria-busy')).not.toBe('true');
      expect(button.getAttribute('aria-disabled')).toBeNull();
    }

    onBooked.mockResolvedValueOnce(true);
    await press(getExposed(screen.container, refresh));
    await settle();
    expect(onBooked).toHaveBeenCalledTimes(2);
    expect(text(screen)).toContain(t('Booked. Your one-on-one is in the list below.'));
    expect(exposedNames(screen.container)).not.toContain(refresh);
    const bookAgain = getExposed(screen.container, book);
    expect(bookAgain.getAttribute('aria-busy')).not.toBe('true');
    expect(bookAgain.getAttribute('aria-disabled')).toBeNull();
    await press(bookAgain);
    expect(exposedNames(screen.container)).toContain(t('Confirm booking'));
  });

  describe.each<'en' | 'es'>(['en', 'es'])('booking confirmation failures in %s', (language: 'en' | 'es') => {
    const copy = {
      en: {
        unconfirmed: "We couldn't confirm your booking. We read your one-on-ones again and it is not there. Confirm booking looks once more before it books.",
        refused: 'The booking could not be saved. Try again.',
      },
      es: {
        unconfirmed: 'No pudimos confirmar tu reserva. Volvimos a leer tus reuniones individuales y no está. Confirmar reserva la busca una vez más antes de reservar.',
        refused: 'No se pudo guardar la reserva. Vuelve a intentarlo.',
      },
    }[language];
    it.each<[string, NonNullable<typeof backend.bookingError>, keyof typeof copy]>([
      ['a lost request', { code: '', message: 'TypeError: Network request failed' }, 'unconfirmed'],
      ['a rate limit without a database code', { code: '', message: 'Too many requests' }, 'unconfirmed'],
      ['a gateway fault without a database code', { code: '', message: 'Upstream unavailable' }, 'unconfirmed'],
      ['a permission refusal without an authentication reason', { code: '42501', message: 'permission denied for function book_appointment' }, 'refused'],
    ])('reports %s and keeps the selected time and place', async (_scenario, failure, kind) => {
      backend.bookingError = failure;
      backend.language = language;
      const t = nativeUiText(language);
      const labels = {
        book: t('Book a time'), type: t('Office hours'), time: language === 'es' ? '9:00 a. m. ET' : '9:00 AM ET',
        place: t('Location, room, or meeting link'), confirm: t('Confirm booking'),
      };
      const screen = await open();
      await bookOneTime(screen, labels);

      expect(text(screen)).toContain(copy[kind]);
      expect(text(screen)).not.toContain(t('Booked. Refresh to see it in the list.'));
      expect(backend.appointments).toHaveLength(0);
      expect(backend.calls.filter((call) => call.name === 'book_appointment')).toHaveLength(1);
      expect(backend.calls.filter((call) => call.name === 'get_appointment_slots')).toHaveLength(1);
      expect(getExposed(screen.container, labels.place).getAttribute('value')).toBe('Union hall');
      expect(getExposed(screen.container, labels.confirm).hasAttribute('disabled')).toBe(false);
    });
  });

  // Record 16114: the grader's walk. The answer to a booking was lost, the page
  // sent the member to a list it had not read again, and then said that the
  // time was taken, although their own booking took it.
  describe.each<'en' | 'es'>(['en', 'es'])('a booking whose answer was lost in %s', (language) => {
    const lost = { code: '', message: 'TypeError: Network request failed' };
    const t = nativeUiText(language);
    const labels = {
      book: t('Book a time'), type: t('Office hours'), time: language === 'es' ? '9:00 a. m. ET' : '9:00 AM ET',
      place: t('Location, room, or meeting link'), confirm: t('Confirm booking'),
    };
    const named = language === 'es' ? /Tu reserva quedó hecha: Horas de oficina con Rae Fixture, .*2026.*Está en la lista de abajo\./ : /Your booking went through: Office hours with Rae Fixture, Tue, Nov 24, 2026, 9:00.*It is in the list below\./;
    const sent = () => backend.calls.filter((call) => call.name === 'book_appointment').length;
    beforeEach(() => { backend.language = language; });

    it('names the booking, shows it in the list and offers no second one', async () => {
      backend.bookingError = { ...lost, applied: true };
      const screen = await open();
      await bookOneTime(screen, labels);
      expect(text(screen)).toMatch(named);
      expect(sent()).toBe(1);
      expect(backend.appointments).toHaveLength(1);
      expect(exposedNames(screen.container)).not.toContain(labels.confirm);
      expect(exposedNames(screen.container).some((name) => name.startsWith(t('Cancel one-on-one')))).toBe(true);
    });

    it('looks once more before the next Confirm sends, and finds one that arrived late', async () => {
      backend.bookingError = lost;
      const screen = await open();
      await bookOneTime(screen, labels);
      backend.bookingError = null;
      rpc('book_appointment', { p_starts_at: '2026-11-24T14:00:00Z', p_duration: 30, p_type: 'office_hours', p_reason: 'general' });
      const before = sent();
      await press(getExposed(screen.container, labels.confirm));
      await settle();
      expect(sent()).toBe(before);
      expect(text(screen)).toMatch(named);
      expect(backend.appointments).toHaveLength(1);
    });

    it('books nothing at another time while the first one stands', async () => {
      backend.bookingError = lost;
      const screen = await open();
      await bookOneTime(screen, labels);
      backend.bookingError = null;
      rpc('book_appointment', { p_starts_at: '2026-11-24T14:00:00Z', p_duration: 30, p_type: 'office_hours', p_reason: 'general' });
      const before = sent();
      await press(getExposed(screen.container, language === 'es' ? '10:00 a. m. ET' : '10:00 AM ET'));
      await press(getExposed(screen.container, labels.confirm));
      await settle();
      expect(sent()).toBe(before);
      expect(text(screen)).toContain(t('Nothing else was booked.'));
    });

    it('sends nothing again while the one-on-ones cannot be read, also after Cancel', async () => {
      backend.bookingError = { ...lost, applied: true };
      backend.ownIDsFailure = true;
      const unread = t("We couldn't confirm your booking, and your one-on-ones could not be read. When you are connected, Confirm booking looks there first, so you do not book twice.");
      const screen = await open();
      await bookOneTime(screen, labels);
      expect(text(screen)).toContain(unread);
      expect(getExposed(screen.container, labels.place).getAttribute('value')).toBe('Union hall');
      await press(getExposed(screen.container, labels.confirm));
      await settle();
      expect(sent()).toBe(1);
      await press(getExposed(screen.container, t('Cancel')));
      expect(text(screen)).toContain(unread);
      backend.ownIDsFailure = false;
      await bookOneTime(screen, labels);
      expect(sent()).toBe(1);
      expect(text(screen)).toMatch(named);
    });

    it('does not call the worker’s own booking taken by somebody else', async () => {
      backend.bookingError = { code: '22023', message: 'that time is no longer available', applied: true };
      const screen = await open();
      await bookOneTime(screen, labels);
      expect(text(screen)).toMatch(named);
      expect(text(screen)).not.toContain(t('That time could not be booked. It may have just been taken. Pick another time.'));
    });
  });

  it('still says that a time was taken when another worker took it', async () => {
    backend.bookingError = { code: '22023', message: 'that time is no longer available' };
    const screen = await open();
    await bookOneTime(screen, { book: 'Book a time', type: 'Office hours', time: '9:00 AM ET', place: 'Location, room, or meeting link', confirm: 'Confirm booking' });
    expect(text(screen)).toContain('That time could not be booked. It may have just been taken. Pick another time.');
    expect(backend.calls.filter((call) => call.name === 'get_appointment_slots')).toHaveLength(2);
  });

  it('explains the three-upcoming cap instead of sending the worker to another time', async () => {
    backend.bookingError = { code: '22023', message: 'you already have 3 upcoming appointments' };
    const screen = await open();
    await bookOneTime(screen, { book: 'Book a time', type: 'Office hours', time: '9:00 AM ET', place: 'Location, room, or meeting link', confirm: 'Confirm booking' });
    expect(text(screen)).toContain('You already have three upcoming one-on-ones. One of them has to take place or be cancelled before you can book another.');
    expect(text(screen)).not.toContain('It may have just been taken');
    // Another time cannot fix the cap, so the times are not read again.
    expect(backend.calls.filter((call) => call.name === 'get_appointment_slots')).toHaveLength(1);
  });

  it('explains the cap in Spanish too', async () => {
    backend.language = 'es';
    backend.bookingError = { code: '22023', message: 'you already have 3 upcoming appointments' };
    const screen = await open();
    await bookOneTime(screen, { book: 'Reservar una hora', type: 'Horas de oficina', time: '9:00 a. m. ET', place: 'Lugar, sala o enlace de la reunión', confirm: 'Confirmar reserva' });
    expect(text(screen)).toContain('Ya tienes tres reuniones individuales próximas.');
  });

  it("names the schedule's saved zone, not the phone's, beside the hours and in the editor", async () => {
    backend.chapterRoles = ['steward'];
    backend.timezone = 'America/Los_Angeles';
    backend.windows = [{ weekday: 1, startMinute: 540, endMinute: 720 }];
    const screen = await open();
    expect(text(screen)).toContain('Monday · 9:00 AM–12:00 PM');
    expect(text(screen)).toContain('Hours are in Pacific time.');
    // #12333: the zone is said in words; the database identifier is not shown.
    expect(text(screen)).not.toContain('America/Los_Angeles');
    expect(text(screen)).not.toContain('in your timezone');
    await press(getExposed(screen.container, 'Set booking hours'));
    expect(text(screen)).toContain('Hours are in Pacific time.');
    // The phone never sends a zone, so saving keeps the saved one.
    await press(getExposed(screen.container, 'Save hours'));
    await settle();
    expect(backend.calls.some((call) => call.name === 'set_appointment_schedule')).toBe(false);
    expect(text(screen)).toContain('Hours are in Pacific time.');
  });

  it('says which zone a first save will use when no schedule exists yet, in Spanish too', async () => {
    backend.chapterRoles = ['steward'];
    backend.timezone = null;
    backend.groupZones = { released: false };
    let screen = await open();
    await settle();
    expect(text(screen)).toContain('Your first save uses the time zone on your profile, or Eastern time if none is set.');
    await screen.unmount();
    view = null;
    backend.language = 'es';
    backend.timezone = 'America/Chicago';
    screen = await open();
    expect(text(screen)).toContain('Las horas están en la hora del Centro.');
    expect(text(screen)).not.toContain('America/Chicago');
  });

  // Ledger 1146: with group clocks released, a first save takes the
  // steward's group zone, so the card names it instead of the profile line.
  // A legacy reply omits personTimeZone (undefined row); #14529's reader keeps
  // that as released, while an explicit null fails closed (case below).
  it.each<{ language: 'en' | 'es'; personTimeZone: string | undefined; line: string }>([
    { language: 'en', personTimeZone: 'Pacific/Honolulu', line: "Your first save uses your group's time zone, Hawaii time." },
    { language: 'es', personTimeZone: 'America/Chicago', line: 'Al guardar por primera vez se usa la zona horaria de tu grupo, la hora del Centro.' },
    { language: 'en', personTimeZone: 'America/Puerto_Rico', line: "Your first save uses your group's time zone, Puerto Rico time." },
    { language: 'en', personTimeZone: undefined, line: "Your first save uses your group's time zone." },
  ])('names the group zone a first save will use once group clocks are released ($language, $personTimeZone)', async ({ language, personTimeZone, line }) => {
    backend.chapterRoles = ['steward'];
    backend.language = language;
    backend.timezone = null;
    backend.groupZones = { released: true, ...(personTimeZone ? { personTimeZone } : {}), organization: { timeZone: 'America/New_York', confirmed: true, confirmedAt: null, canChange: false }, chapters: [], units: [] };
    const screen = await open();
    await settle();
    expect(text(screen)).toContain(line);
    expect(text(screen)).not.toContain('time zone on your profile');
    expect(text(screen)).not.toContain('zona horaria de tu perfil');
    if (personTimeZone) expect(text(screen)).not.toContain(personTimeZone);
  });

  // Ledger 1158: a group-zone read that failed cannot tell released from held,
  // so the card names both possibilities rather than the held sentence.
  // An explicit personTimeZone: null is a malformed reply, not a legacy one:
  // the reader fails closed (#14529), so the card says the same as a failed read.
  it.each<{ language: 'en' | 'es'; reply: string; groupZones: unknown; line: string }>([
    { language: 'en', reply: 'no reply', groupZones: null, line: "Your first save uses your group's time zone, or the one on your profile." },
    { language: 'es', reply: 'no reply', groupZones: null, line: 'Al guardar por primera vez se usa la zona horaria de tu grupo, o la de tu perfil.' },
    { language: 'en', reply: 'explicit null zone', groupZones: { released: true, personTimeZone: null, organization: { timeZone: 'America/New_York', confirmed: true, confirmedAt: null, canChange: false }, chapters: [], units: [] }, line: "Your first save uses your group's time zone, or the one on your profile." },
    { language: 'es', reply: 'explicit null zone', groupZones: { released: true, personTimeZone: null, organization: { timeZone: 'America/New_York', confirmed: true, confirmedAt: null, canChange: false }, chapters: [], units: [] }, line: 'Al guardar por primera vez se usa la zona horaria de tu grupo, o la de tu perfil.' },
  ])('names both zones a first save may use when the group-zone read fails, in $language ($reply)', async ({ language, groupZones, line }) => {
    backend.chapterRoles = ['steward'];
    backend.language = language;
    backend.timezone = null;
    backend.groupZones = groupZones;
    const screen = await open();
    await settle();
    expect(text(screen)).toContain(line);
    expect(text(screen)).not.toContain('Eastern time if none is set');
  });

  it.each<{ language: 'en' | 'es'; line: string }>([
    { language: 'en', line: 'Hours are in Puerto Rico time.' },
    { language: 'es', line: 'Las horas están en la hora de Puerto Rico.' },
  ])('names an unlisted schedule zone by its place, not its identifier, in $language', async ({ language, line }) => {
    backend.chapterRoles = ['steward'];
    backend.language = language;
    backend.timezone = 'America/Puerto_Rico';
    backend.windows = [{ weekday: 1, startMinute: 540, endMinute: 720 }];
    const screen = await open();
    expect(text(screen)).toContain(line);
    expect(text(screen)).not.toContain('America/Puerto_Rico');
    expect(text(screen)).not.toContain('Puerto_Rico');
  });
});


it('shows loading and empty history inside the one-on-one the worker tapped', async () => {
  const upcomingAppointment: MobileAppointment = {
    id: 'upcoming', startsAt: '2026-11-24T14:00:00Z', endsAt: '2026-11-24T14:30:00Z',
    status: 'confirmed', appointmentType: 'office_hours',
  };
  backend.appointments = [
    upcomingAppointment,
    { id: 'past', startsAt: '2026-11-10T15:00:00Z', endsAt: '2026-11-10T15:30:00Z', status: 'completed', appointmentType: 'contract_questions' },
  ];
  let finishHistory: (history: MobileAppointmentHistory) => void = () => {};
  backend.pendingHistory = new Promise((resolve) => { finishHistory = resolve; });
  const { container } = await open();
  const upcoming = getExposed(container, /^Office hours, Confirmed/);
  const past = getExposed(container, /^Contract questions, Completed/);
  const upcomingCard = upcoming.parentElement!;
  const pastCard = past.parentElement!;

  await press(upcoming);

  expect(upcomingCard.textContent).toContain('Loading history');
  expect(upcoming.getAttribute('aria-expanded')).toBe('true');
  expect(pastCard.textContent).not.toContain('Loading history');

  await act(async () => { finishHistory({ appointment: upcomingAppointment, items: [], nextBefore: null, nextBeforeID: null }); });

  expect(upcomingCard.textContent).toContain('One-on-one history');
  expect(upcomingCard.textContent).toContain('No changes were recorded for this one-on-one.');
  expect(pastCard.textContent).not.toContain('One-on-one history');

  backend.pendingHistory = null;
  await press(past);
  expect(upcomingCard.textContent).not.toContain('One-on-one history');
  expect(pastCard.textContent).toContain('One-on-one history');

  await press(past);
  expect(past.getAttribute('aria-expanded')).toBe('false');
  expect(container.textContent).not.toContain('One-on-one history');
});

it.each<{ language: 'en' | 'es'; historyDate: string; title: string; member: string; system: string; chapterStaff: string; actions: string[] }>([
  { language: 'en', historyDate: 'Fri, Jul 3, 2026, 10:15 PM ET', title: 'One-on-one history', member: 'Worker', system: 'System', chapterStaff: 'Campaign staff', actions: ['Booked', 'Rescheduled', 'Reassigned', 'Cancelled', 'Completed', 'No-show', 'Reminder sent'] },
  { language: 'es', historyDate: 'vie, 3 jul 2026, 10:15 p. m. ET', title: 'Historial de la reunión individual', member: 'Trabajador', system: 'Sistema', chapterStaff: 'Personal de la campaña', actions: ['Reservada', 'Reprogramada', 'Reasignada', 'Cancelada', 'Completada', 'No asistió', 'Recordatorio enviado'] },
])('shows one-on-one history meetings and the one-on-one clock in $language', async ({ language, historyDate, title, member, system, chapterStaff, actions }) => {
  vi.stubEnv('TZ', 'Asia/Tokyo');
  try {
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Asia/Tokyo');
    backend.language = language;
    backend.appointments = [{
      id: 'appointment-fixture', startsAt: '2026-11-24T14:00:00Z', endsAt: '2026-11-24T14:30:00Z',
      status: 'confirmed', appointmentType: 'office_hours',
    }];
    backend.historyItems = [
      { id: 'event-1', action: 'booked', createdAt: '2026-07-04 02:15:00.123456+00', actorKind: 'member', detail: {} },
      { id: 'event-2', action: 'reminder_sent', createdAt: 'invalid', actorKind: 'system', detail: {} },
      ...['rescheduled', 'reassigned', 'cancelled', 'completed', 'no_show'].map((action) => ({
        id: action, action, createdAt: '2026-07-04 02:15:00.123456+00', actorKind: 'chapter-staff', detail: {},
      })),
    ];
    const screen = await open();
    const typeLabel = nativeUiText(language)('Office hours');
    const historyButton = getExposed(screen.container, new RegExp(`^${typeLabel},`, 'u'));
    await press(historyButton);
    await settle();
    expect(historyButton.textContent).toContain(language === 'es' ? 'Ocultar historial' : 'Hide history');
    expect(text(screen)).toContain(title);
    expect(text(screen)).toContain(`${member} · ${historyDate}`);
    expect(text(screen)).toContain(`${system} · ${nativeUiText(language)('Time unavailable')}`);
    expect(text(screen)).toContain(`${chapterStaff} · ${historyDate}`);
    for (const action of actions) expect(text(screen)).toContain(action);
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each<['en' | 'es', string, string]>([
  ['en', 'Choose what the one-on-one is about before confirming.', 'Choose an open time before confirming.'],
  ['es', 'Elige el motivo de la reunión individual antes de confirmar.', 'Elige una hora disponible antes de confirmar.'],
])('tells why booking is disabled in %s and clears the reason after a time is chosen', async (language, typeReason, timeReason) => {
  backend.language = language;
  const t = nativeUiText(language);
  const screen = await open();
  await press(getExposed(screen.container, t('Book a time')));
  await settle();

  const confirm = () => getExposed(screen.container, t('Confirm booking'));
  expect(confirm().getAttribute('aria-disabled')).toBe('true');
  expect(confirm().getAttribute('aria-description')).toBe(typeReason);
  await press(confirm());
  expect(confirm().nextElementSibling?.textContent).toBe(typeReason);

  await press(getExposed(screen.container, t('Office hours')));
  await settle();
  expect(confirm().getAttribute('aria-description')).toBe(timeReason);
  await press(confirm());
  expect(confirm().nextElementSibling?.textContent).toBe(timeReason);
  expect(backend.calls.some((entry) => entry.name === 'book_appointment')).toBe(false);

  await press(getExposed(screen.container, language === 'es' ? '9:00 a. m. ET' : '9:00 AM ET'));
  expect(confirm().getAttribute('aria-disabled')).not.toBe('true');
  expect(confirm().getAttribute('aria-description')).toBeNull();
  expect(screen.container.textContent).not.toContain(timeReason);
});

// #13874 ledger 1776: when the reread after a save fails, one
// control offers the reread, and the control pressed keeps the spinner until
// the read ends; it never moves to a second control.
describe('who shows the booking hours reread', () => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps one Try again that owns the reread after a failed read (%s)', async (language) => {
    backend.language = language;
    backend.windows = [{ weekday: 1, startMinute: 540, endMinute: 600 }];
    const t = nativeUiText(language);
    const rereadControls = (screen: Rendered) => exposedNames(screen.container).filter((name) => name === t('Refresh') || name === t('Try again'));
    view = await render(<AppointmentHoursCard t={t} />);
    const screen = view;
    await settle();
    await press(getExposed(screen.container, t('Set booking hours')));
    await press(getExposed(screen.container, t('Add hours')));
    backend.deskFailures = 1;
    await press(getExposed(screen.container, t('Save hours')));
    await settle();
    expect(backend.windows).toHaveLength(2);
    expect(text(screen)).toContain(t('Your booking hours could not be read.'));
    expect(rereadControls(screen)).toEqual([t('Try again')]);
    expect(text(screen)).toContain(t('Booking hours saved.'));
    expect(text(screen)).not.toContain(t('Refresh to see your saved hours.'));

    const retry = getExposed(screen.container, t('Try again'));
    let release!: () => void;
    backend.deskGate = new Promise<void>((resolve) => { release = resolve; });
    await press(retry);
    await settle();
    // The pressed control stays, alone, and says the read is running.
    expect(rereadControls(screen)).toEqual([t('Try again')]);
    expect(getExposed(screen.container, t('Try again'))).toBe(retry);
    expect(retry.getAttribute('aria-busy')).toBe('true');

    await act(async () => { release(); });
    await settle();
    expect(rereadControls(screen)).toEqual([]);
    expect(text(screen)).not.toContain(t('Your booking hours could not be read.'));
    expect(text(screen)).toContain(t('Booking hours saved.'));
    expect(backend.calls.filter((call) => call.name === 'set_appointment_windows')).toHaveLength(1);
  });

  it('keeps Refresh as the one reread control when its own read fails, then offers Try again alone', async () => {
    backend.windows = [{ weekday: 1, startMinute: 540, endMinute: 600 }];
    const rereadControls = (screen: Rendered) => exposedNames(screen.container).filter((name) => name === 'Refresh' || name === 'Try again');
    view = await render(<AppointmentHoursCard t={nativeUiText('en')} />);
    const screen = view;
    await settle();
    await press(getExposed(screen.container, 'Set booking hours'));
    await press(getExposed(screen.container, 'Add hours'));
    backend.proof = 'unavailable';
    await press(getExposed(screen.container, 'Save hours'));
    await settle();
    expect(rereadControls(screen)).toEqual(['Refresh']);
    expect(text(screen)).toContain('Refresh to see your saved hours.');
    backend.proof = 'current';
    const refresh = getExposed(screen.container, 'Refresh');
    let release!: () => void;
    backend.deskGate = new Promise<void>((resolve) => { release = resolve; });
    backend.deskFailures = 1;
    await press(refresh);
    await settle();
    expect(rereadControls(screen)).toEqual(['Refresh']);
    expect(refresh.getAttribute('aria-busy')).toBe('true');
    await act(async () => { release(); });
    await settle();
    expect(text(screen)).toContain('Your booking hours could not be read.');
    expect(rereadControls(screen)).toEqual(['Try again']);
    expect(text(screen)).toContain('Booking hours saved.');
    expect(text(screen)).not.toContain('Refresh to see your saved hours.');
    expect(getExposed(screen.container, 'Try again').getAttribute('aria-busy')).not.toBe('true');
  });
});

// Record 14771: a member cancels their own appointment from the phone through
// cancel_appointment, the RPC the website calls, after the shared native
// confirmation with the destructive style.
describe('a worker cancels their own one-on-one', () => {
  const own = (overrides: Partial<MobileAppointment> = {}, owner = 'member-a'): MobileAppointment => {
    const item: MobileAppointment = {
      id: 'own-1', startsAt: '2026-11-18T15:00:00Z', endsAt: '2026-11-18T15:30:00Z', status: 'confirmed',
      appointmentType: 'meeting', reasonCategory: 'general', ...overrides,
    };
    backend.owners[item.id] = owner;
    return item;
  };
  const cancelName = (container: HTMLElement) => exposedNames(container).find((name) => name.startsWith('Cancel one-on-one:'));

  async function cancelThroughDialog(container: HTMLElement, choice: 'destructive' | 'cancel' = 'destructive') {
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    await press(getExposed(container, cancelName(container)!));
    expect(alert.mock.calls[0]?.[0]).toBe('Cancel this one-on-one?');
    const buttons = alert.mock.calls[0]?.[2] ?? [];
    expect(buttons.map((button) => [button.text, button.style])).toEqual([['Keep one-on-one', 'cancel'], ['Cancel one-on-one', 'destructive']]);
    await act(async () => { buttons.find((button) => button.style === choice)?.onPress?.(); });
    await settle();
    alert.mockRestore();
  }

  it('cancels after the confirmation, moves it out of Upcoming and says so', async () => {
    backend.appointments = [own()];
    const container = (await open()).container;
    expect(text(view!)).not.toContain('Past and closed');
    await cancelThroughDialog(container);
    expect(backend.calls.filter((call) => call.name === 'cancel_appointment')).toEqual([{ name: 'cancel_appointment', args: { p_id: 'own-1' } }]);
    expect(text(view!)).toContain('One-on-one cancelled. The committee has been told.');
    // The list was read again: it now sits under Past and closed, marked Cancelled.
    expect(text(view!)).toContain('Past and closed');
    expect(text(view!)).toContain('Cancelled');
    expect(cancelName(container)).toBeUndefined();
  });

  it('shows the list without Cancel when the own-appointment read fails', async () => {
    backend.appointments = [own()];
    backend.ownIDsFailure = true;
    const container = (await open()).container;
    expect(text(view!)).toContain('Upcoming');
    expect(cancelName(container)).toBeUndefined();
  });

  it('keeps the one-on-one when the worker chooses Keep one-on-one', async () => {
    backend.appointments = [own()];
    const container = (await open()).container;
    await cancelThroughDialog(container, 'cancel');
    expect(backend.calls.some((call) => call.name === 'cancel_appointment')).toBe(false);
    expect(cancelName(container)).toBeDefined();
  });

  it.each<[string, MobileAppointment]>([
    ['booked by someone else (the committee member on it)', own({}, 'steward-fixture-1')],
    ['already started', own({ startsAt: '2026-11-17T16:45:00Z', endsAt: '2026-11-17T17:30:00Z' })],
    ['already ended', own({ startsAt: '2026-11-16T15:00:00Z', endsAt: '2026-11-16T15:30:00Z' })],
    ['already cancelled', own({ status: 'cancelled' })],
  ])('offers no Cancel on a one-on-one %s', async (_label, item) => {
    backend.appointments = [item];
    const container = (await open()).container;
    expect(cancelName(container)).toBeUndefined();
  });

  it.each<[{ code: string; message: string }, string]>([
    [{ code: '22023', message: 'this appointment already ended' }, 'This one-on-one has already ended, so it can’t be cancelled. Nothing was changed.'],
    [{ code: '22023', message: 'appointment unavailable' }, 'This one-on-one can’t be cancelled: it may already be cancelled, or it isn’t yours. Nothing was changed. Refresh the list to see where it stands.'],
    [{ code: '42501', message: 'authentication required' }, 'Sign in again, with two-step verification if your account uses it, then cancel. Nothing was changed.'],
    [{ code: '08006', message: 'connection failure' }, 'We couldn’t confirm the cancellation. Refresh the list to check before you try again.'],
  ])('says why when the server refuses (%o) and keeps the one-on-one', async (error, message) => {
    backend.appointments = [own()];
    backend.cancelError = error;
    const container = (await open()).container;
    await cancelThroughDialog(container);
    expect(text(view!)).toContain(message);
    expect(backend.appointments[0]!.status).toBe('confirmed');
    expect(getExposed(container, 'Refresh')).toBeTruthy();
  });

  it('speaks Spanish, informal, when the worker reads the app in Spanish', async () => {
    backend.language = 'es';
    backend.appointments = [own()];
    const container = (await open()).container;
    const es = nativeUiText('es');
    const name = exposedNames(container).find((item) => item.startsWith(`${es('Cancel one-on-one')}:`));
    expect(name).toBeDefined();
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    await press(getExposed(container, name!));
    expect(alert.mock.calls[0]?.[0]).toBe('¿Cancelar esta reunión individual?');
    // #14961: the appointment's own key, so the feminine Spanish stays with la reunión individual.
    expect(alert.mock.calls[0]?.[2]?.map((button) => button.text)).toEqual(['Mantener la reunión individual', es('Cancel one-on-one')]);
    await act(async () => { alert.mock.calls[0]?.[2]?.find((button) => button.style === 'destructive')?.onPress?.(); });
    await settle();
    alert.mockRestore();
    expect(text(view!)).toContain('Reunión individual cancelada. Ya le avisamos al comité.');
  });

  // Record 14901: the list's reference time is fixed when it was read, and the
  // server still takes a cancel until the end, so the phone re-reads the clock.
  const startsSoon = () => own({ startsAt: '2026-11-17T17:05:00Z', endsAt: '2026-11-17T17:35:00Z' });
  const started = 'This one-on-one has already started, so it can’t be cancelled. Nothing was changed.';

  it('refuses Cancel pressed after the start, changes nothing and reads the list again', async () => {
    backend.appointments = [startsSoon()];
    const container = (await open()).container;
    expect(cancelName(container)).toBeDefined();
    vi.setSystemTime(new Date('2026-11-17T17:06:00Z'));
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    await press(getExposed(container, cancelName(container)!));
    await settle();
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
    expect(backend.calls.some((call) => call.name === 'cancel_appointment')).toBe(false);
    expect(text(view!)).toContain(started);
    expect(backend.appointments[0]!.status).toBe('confirmed');
    expect(cancelName(container)).toBeUndefined();
  });

  it.each<['en' | 'es', string]>([
    ['en', started],
    ['es', 'Esta reunión individual ya empezó, así que no se puede cancelar. No se cambió nada.'],
  ])('refuses a confirm that comes after the start in %s', async (language, message) => {
    backend.language = language;
    backend.appointments = [startsSoon()];
    const container = (await open()).container;
    const label = `${nativeUiText(language)('Cancel one-on-one')}:`;
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    await press(getExposed(container, exposedNames(container).find((name) => name.startsWith(label))!));
    vi.setSystemTime(new Date('2026-11-17T17:05:00Z'));
    await act(async () => { alert.mock.calls[0]?.[2]?.find((button) => button.style === 'destructive')?.onPress?.(); });
    await settle();
    alert.mockRestore();
    expect(backend.calls.some((call) => call.name === 'cancel_appointment')).toBe(false);
    expect(text(view!)).toContain(message);
    expect(exposedNames(container).some((name) => name.startsWith(label))).toBe(false);
  });

  it('sends nothing for a second confirm while the first cancel is in flight', async () => {
    backend.appointments = [own()];
    let release = () => {};
    backend.cancelGate = new Promise<void>((resolve) => { release = resolve; });
    const container = (await open()).container;
    const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => {});
    // Two dialogs opened before either is confirmed, then both confirmed at once.
    await press(getExposed(container, cancelName(container)!));
    await press(getExposed(container, cancelName(container)!));
    const confirms = alert.mock.calls.map((call) => call[2]?.find((button) => button.style === 'destructive'));
    expect(confirms).toHaveLength(2);
    await act(async () => { confirms.forEach((button) => button?.onPress?.()); });
    await act(async () => { release(); });
    await settle();
    alert.mockRestore();
    expect(backend.calls.filter((call) => call.name === 'cancel_appointment')).toHaveLength(1);
    expect(text(view!)).toContain('One-on-one cancelled. The committee has been told.');
    expect(text(view!)).not.toContain('Nothing was changed.');
  });
});

// #15526: a PIN session is asked for the password; the page is drawn again.
describe('where to meet, through the password sign-in', () => {
  afterEach(forgetPasswordSignIn);
  const fill = async (view: Rendered) => {
    await press(getExposed(view.container, 'Book a time'));
    await settle();
    await press(getExposed(view.container, 'Issue follow-up'));
    await settle();
    await type(getExposed(view.container, 'Location, room, or meeting link'), 'The break room on the second floor');
  };
  it('is back with what the one-on-one is about, and the open times are read again', async () => {
    const first = await open();
    await fill(first);
    await passwordSignIn(() => first.unmount());
    backend.calls = [];
    const next = await open();
    expect((getExposed(next.container, 'Location, room, or meeting link') as HTMLInputElement).value).toBe('The break room on the second floor');
    expect(backend.calls.map((call) => call.name)).toContain('get_appointment_slots');
  });
});

// Review of PR #17025: with the place still empty, a length picked on the
// reopened form gave way to the older one when the first booking was refused.
it.each<['clientGate' | 'bookingGate', string]>([['clientGate', 'a failed session check'], ['bookingGate', 'a server refusal']])(
  'keeps the length and committee member picked on the reopened booking form (%s: %s)', async (gate) => {
    let refuse: () => void = () => undefined;
    const held = new Promise<void>((resolve, reject) => { refuse = () => (gate === 'clientGate' ? reject(new WriterSessionChanged()) : resolve()); });
    held.catch(() => undefined);
    backend.bookingError = { code: '42501', message: 'permission denied for function book_appointment' };
    const first = await open();
    await press(getExposed(first.container, 'Book a time'));
    await settle();
    await press(getExposed(first.container, 'Office hours'));
    await press(getExposed(first.container, '20 min'));
    await settle();
    await press(getExposed(first.container, '9:00 AM ET'));
    await type(getExposed(first.container, 'Location, room, or meeting link'), 'Room 3');
    backend[gate] = held;
    await press(getExposed(first.container, 'Confirm booking'));
    await first.unmount();

    const second = await open();
    await press(getExposed(second.container, 'Book a time'));
    await settle();
    await press(getExposed(second.container, '45 min'));
    await press(getExposed(second.container, 'Rae Fixture'));
    await act(async () => { refuse(); });
    await settle();
    expect((getExposed(second.container, 'Location, room, or meeting link') as HTMLInputElement).value).toBe('Room 3');
    backend[gate] = null;
    backend.bookingError = null;
    await settle();
    await press(getExposed(second.container, '9:00 AM ET'));
    await press(getExposed(second.container, 'Confirm booking'));
    await settle();
    // The subject came back with the place; the length and the steward are the newer picks.
    expect(backend.calls.filter((call) => call.name === 'book_appointment').at(-1)?.args)
      .toMatchObject({ p_type: 'office_hours', p_duration: 45, p_steward: 'steward-fixture-1', p_place: 'Room 3' });
  });

// Record 17130: as on the New task form, a booking without an answer went
// without a word when its page was left.
describe.each<['en' | 'es', 'ios' | 'android']>([['en', 'ios'], ['es', 'ios'], ['en', 'android'], ['es', 'android']])('a booking whose answer never came, after its page was left (%s, %s)', (language, os) => {
  const t = nativeUiText(language);
  const labels = {
    book: t('Book a time'), type: t('Office hours'), time: language === 'es' ? '9:00 a. m. ET' : '9:00 AM ET',
    place: t('Location, room, or meeting link'), confirm: t('Confirm booking'),
  };
  const warning = language === 'es' ? /Tu reserva para .*24 nov 2026.* no está confirmada; todavía no cuentes con ella\./ : /Your booking for Tue, Nov 24, 2026, 9:00.* is not confirmed, so do not count on it yet\./;
  const sent = () => backend.calls.filter((call) => call.name === 'book_appointment').length;
  const bookAndLeave = async () => {
    let release: () => void = () => undefined;
    backend.bookingError = { code: '', message: 'TypeError: Network request timed out' };
    backend.bookingGate = new Promise((resolve) => { release = resolve; });
    const first = await open();
    await bookOneTime(first, labels);
    await first.unmount();
    return async () => { await act(async () => { release(); }); backend.bookingGate = null; backend.bookingError = null; await settle(); };
  };
  beforeEach(() => { setPlatform(os); backend.language = language; });

  it('says so on the page, and names the booking when it was made after all', async () => {
    await (await bookAndLeave())();
    rpc('book_appointment', { p_starts_at: '2026-11-24T14:00:00Z', p_duration: 30, p_type: 'office_hours', p_reason: 'general' });
    const before = sent();
    const shown: (string | null)[] = [];
    const page: KeyboardReveal = { reveal: () => undefined, release: () => undefined, bringIntoView: (line) => { shown.push(line instanceof HTMLElement ? line.textContent : null); } };
    said.length = 0;
    const screen = await render(<RevealContext.Provider value={page}><LiveAppointmentsFeature /></RevealContext.Provider>);
    view = screen;
    await settle();
    expect(text(screen)).toMatch(warning);
    // The card stands far down the page at the largest text.
    await vi.waitFor(() => { expect(shown.join()).toMatch(warning); });
    // The time stands on the page; somebody nearby does not hear it.
    expect(said).toEqual([t('Your last booking is not confirmed, so do not count on it yet.')]);
    await press(getExposed(screen.container, t('Check my booking')));
    await settle();
    expect(text(screen)).toContain(language === 'es' ? 'Tu reserva quedó hecha: Horas de oficina' : 'Your booking went through: Office hours');
    expect(text(screen)).not.toMatch(warning);
    expect(sent()).toBe(before);
  });

  it('gives the choices back when it was not made, and then books once', async () => {
    await (await bookAndLeave())();
    const screen = await open();
    await press(getExposed(screen.container, t('Check my booking')));
    await settle();
    expect(text(screen)).toContain(t('We read your one-on-ones again and that booking is not there. Your choices are back. Pick a time and confirm again.'));
    expect(text(screen)).not.toMatch(warning);
    expect(getExposed(screen.container, labels.place).getAttribute('value')).toBe('Union hall');
    await press(getExposed(screen.container, labels.time));
    await press(getExposed(screen.container, labels.confirm));
    await settle();
    expect(sent()).toBe(2);
    expect(backend.appointments).toHaveLength(1);
  });

  it('keeps the warning while the one-on-ones cannot be read, and Confirm looks first', async () => {
    await (await bookAndLeave())();
    rpc('book_appointment', { p_starts_at: '2026-11-24T14:00:00Z', p_duration: 30, p_type: 'office_hours', p_reason: 'general' });
    backend.ownIDsFailure = true;
    const before = sent();
    const screen = await open();
    await press(getExposed(screen.container, t('Check my booking')));
    await settle();
    expect(text(screen)).toMatch(warning);
    expect(exposedNames(screen.container)).toContain(t('Check my booking'));
    await screen.unmount();
    const next = await open();
    expect(text(next)).toMatch(warning);
    backend.ownIDsFailure = false;
    await bookOneTime(next, { ...labels, time: language === 'es' ? '10:00 a. m. ET' : '10:00 AM ET' });
    expect(sent()).toBe(before);
    expect(text(next)).toContain(t('Nothing else was booked.'));
  });

  it('sends nothing more while the first is on its way, and shows nothing of it after a sign-out', async () => {
    const finish = await bookAndLeave();
    const screen = await open();
    expect(text(screen)).toContain(t('Your booking is still being sent.'));
    backend.bookingGate = null;
    await bookOneTime(screen, labels);
    expect(sent()).toBe(1);
    await screen.unmount();
    clearHeldDrafts();
    await finish();
    const next = await open();
    expect(text(next)).not.toMatch(warning);
    expect(text(next)).not.toContain(t('Your booking is still being sent.'));
  });

  // Record 17146: a booking that Check my booking did not find can still land.
  const lost = '2026-11-24T14:00:00.000Z';
  const ten = { ...labels, time: language === 'es' ? '10:00 a. m. ET' : '10:00 AM ET' };
  const landsLate = () => rpc('book_appointment', { p_starts_at: '2026-11-24T14:00:00Z', p_duration: 30, p_type: 'office_hours', p_reason: 'general' });
  const notThere = language === 'es' ? 'Volvimos a leer tus reuniones individuales y esa reserva no está.' : 'We read your one-on-ones again and that booking is not there.';
  const back = language === 'es' ? 'Recuperamos lo que elegiste.' : 'Your choices are back.';
  const placeValue = (screen: Rendered) => getExposed(screen.container, labels.place).getAttribute('value');
  const checkFindsNothing = async () => {
    await (await bookAndLeave())();
    const screen = await open();
    await press(getExposed(screen.container, t('Check my booking')));
    await settle();
    expect(text(screen)).toContain(notThere);
    backend.looks = [];
    return screen;
  };
  const pickTenAndConfirm = async (screen: Rendered) => {
    await press(getExposed(screen.container, ten.time));
    await press(getExposed(screen.container, labels.confirm));
    await settle();
  };

  it('looks for it once more at Confirm booking, without the warning, and books nothing beside it', async () => {
    const screen = await checkFindsNothing();
    landsLate();
    const before = sent();
    expect(text(screen)).not.toMatch(warning);
    await pickTenAndConfirm(screen);
    expect(backend.looks).toEqual([lost]);
    expect(sent()).toBe(before);
    expect(backend.appointments).toHaveLength(1);
    expect(text(screen)).toContain(language === 'es' ? 'Tu reserva quedó hecha: Horas de oficina' : 'Your booking went through: Office hours');
    expect(text(screen)).toContain(t('Nothing else was booked.'));
    // A second appointment is the person's own decision, and nothing is looked for then.
    backend.looks = [];
    await bookOneTime(screen, ten);
    expect(backend.looks).toEqual([]);
    expect(backend.appointments).toHaveLength(2);
  });

  it('still looks for it after the page was left again, and warns nowhere', async () => {
    await (await checkFindsNothing()).unmount();
    const work = await render(<UnansweredBookingNotice />);
    expect(text(work)).toBe('');
    await work.unmount();
    const screen = await open();
    expect(text(screen)).not.toMatch(warning);
    expect(exposedNames(screen.container)).not.toContain(t('Check my booking'));
    landsLate();
    await settle();
    await pickTenAndConfirm(screen);
    expect(backend.appointments).toHaveLength(1);
    expect(text(screen)).toContain(t('Nothing else was booked.'));
  });

  it('books nothing when that look fails, and looks again the next time', async () => {
    const screen = await checkFindsNothing();
    landsLate();
    backend.ownIDsFailure = true;
    const before = sent();
    await pickTenAndConfirm(screen);
    expect(sent()).toBe(before);
    expect(text(screen)).not.toContain(notThere);
    expect(text(screen)).toContain(language === 'es' ? 'no se pudieron leer tus reuniones individuales' : 'your one-on-ones could not be read');
    backend.ownIDsFailure = false;
    await press(getExposed(screen.container, labels.confirm));
    await settle();
    expect(sent()).toBe(before);
    expect(text(screen)).toContain(t('Nothing else was booked.'));
  });

  it('still looks for it when Cancel follows a look that failed', async () => {
    const screen = await checkFindsNothing();
    landsLate();
    backend.ownIDsFailure = true;
    await pickTenAndConfirm(screen);
    await press(getExposed(screen.container, t('Cancel')));
    await settle();
    backend.ownIDsFailure = false;
    backend.looks = [];
    await bookOneTime(screen, ten);
    expect(backend.looks).toEqual([lost]);
    expect(backend.appointments).toHaveLength(1);
    expect(text(screen)).toContain(t('Nothing else was booked.'));
  });

  // Record 17221: two lost bookings. An earlier look did not find the first;
  // Cancel lets go only of one whose newest look found nothing.
  it.each<['first' | 'second', string[]]>([['first', [lost]], ['second', ['2026-11-24T15:00:00.000Z']]])(
    'after Check my booking could not look for the %s of two, Cancel keeps that one', async (which, looks) => {
      const screen = await checkFindsNothing();
      backend.bookingError = { code: '', message: 'TypeError: Network request timed out' };
      await pickTenAndConfirm(screen);
      backend.bookingError = null;
      expect(sent()).toBe(2);
      await screen.unmount();
      const next = await open();
      await press(getExposed(next.container, labels.book));
      await settle();
      backend.unreadAt = looks[0] ?? null;
      await press(getExposed(next.container, t('Check my booking')));
      await settle();
      expect(text(next)).toContain(language === 'es' ? 'no se pudieron leer tus reuniones individuales' : 'your one-on-ones could not be read');
      await press(getExposed(next.container, t('Cancel')));
      await settle();
      backend.unreadAt = null;
      backend.looks = [];
      rpc('book_appointment', { p_starts_at: looks[0], p_duration: 30, p_type: 'office_hours', p_reason: 'general' });
      const before = sent();
      await bookOneTime(next, which === 'first' ? ten : labels);
      expect(backend.looks).toEqual(looks);
      expect(sent()).toBe(before);
      expect(backend.appointments).toHaveLength(1);
      expect(text(next)).toContain(t('Nothing else was booked.'));
    },
  );

  it('looks for nothing after Cancel let it go', async () => {
    const screen = await checkFindsNothing();
    await press(getExposed(screen.container, t('Cancel')));
    await settle();
    expect(text(screen)).not.toContain(notThere);
    await bookOneTime(screen, ten);
    expect(backend.looks).toEqual([]);
    expect(backend.appointments).toHaveLength(1);
  });

  it.each(['another campaign', 'another login'])('looks for nothing in %s', async (change) => {
    await (await checkFindsNothing()).unmount();
    if (change === 'another campaign') backend.chapterID = 'chapter-other';
    else clearHeldDrafts();
    const screen = await open();
    await bookOneTime(screen, ten);
    expect(backend.looks).toEqual([]);
    expect(backend.appointments).toHaveLength(1);
  });

  it('looks for nothing when no booking was lost', async () => {
    await bookOneTime(await open(), labels);
    expect(backend.looks).toEqual([]);
    expect(backend.appointments).toHaveLength(1);
  });

  it('keeps a place typed meanwhile, and does not say that the choices are back', async () => {
    await (await bookAndLeave())();
    const screen = await open();
    await press(getExposed(screen.container, labels.book));
    await settle();
    await type(getExposed(screen.container, labels.place), 'Room 3');
    await press(getExposed(screen.container, t('Check my booking')));
    await settle();
    expect(text(screen)).not.toContain(back);
    expect(text(screen)).toContain(t('We read your one-on-ones again and that booking is not there. Confirm booking looks once more before it books.'));
    expect(text(screen)).not.toMatch(warning);
    expect(placeValue(screen)).toBe('Room 3');
  });

  it('gives the place back when the page was being refreshed during the look', async () => {
    await (await bookAndLeave())();
    const screen = await open();
    let release: () => void = () => undefined;
    backend.lookGate = new Promise((resolve) => { release = resolve; });
    await press(getExposed(screen.container, t('Check my booking')));
    backend.refreshing = true;
    await screen.rerender(<LiveAppointmentsFeature />);
    await act(async () => { release(); });
    await settle();
    expect(text(screen)).not.toContain(back);
    backend.refreshing = false;
    await screen.rerender(<LiveAppointmentsFeature />);
    await settle();
    expect(placeValue(screen)).toBe('Union hall');
    expect(text(screen)).toContain(`${notThere} ${back}`);
    expect(text(screen)).not.toMatch(warning);
  });
});

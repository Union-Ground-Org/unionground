// BUG-UG-NATIVE-IOS-APPOINTMENTS-NO-HOURS-OR-BOOKING-20261117:
// the phone's booking-hours editor and member booking flow use the website's
// own choices and rules (src/views/AppointmentsView.jsx and
// src/lib/stewardAvailability.js). The server stays the authority: the window
// check below only refuses what set_appointment_windows would refuse anyway,
// and every open time on screen came from get_appointment_slots.
import { appointmentWindowsError as webAppointmentWindowsError } from '../../../../src/lib/stewardAvailability.js';
import { addDays, zoneDay, zoneLabel } from '../../../../src/lib/zoneTime.js';
import { deviceTimeZoneLabel, parseDatabaseTimestamp } from './evidenceTimestamp';
import type { NativeUiKey } from './nativeUiCopy';
import { mobileRegionalFormatter, mobileScreenFormatter, type OrganizationRegionalFormats } from './organizationRegionalFormats';

export const APPOINTMENT_TYPES = ['office_hours', 'grievance_followup', 'onboarding', 'contract_questions'] as const;
export type AppointmentType = typeof APPOINTMENT_TYPES[number];
export const APPOINTMENT_DURATIONS: readonly [20, 30, 45] = [20, 30, 45];
export type AppointmentDuration = typeof APPOINTMENT_DURATIONS[number];

export const APPOINTMENT_TYPE_LABELS = {
  office_hours: 'Office hours',
  grievance_followup: 'Issue follow-up',
  onboarding: 'Onboarding',
  contract_questions: 'Contract questions',
} as const satisfies Record<AppointmentType, string>;

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

export type AppointmentWindow = { weekday: number; startMinute: number; endMinute: number };

// The steps a phone stepper moves a start or end time by.
export const WINDOW_STEP_MINUTES = 15;
const DAY_MINUTES = 1440;
const LATEST_START = 1425;
const EARLIEST_END = 15;

export type AppointmentWindowsProblem = 'invalid' | 'overlap' | null;

/** The website's own pre-save check, with its message key reduced to a kind. */
export function appointmentWindowsProblem(windows: readonly AppointmentWindow[]): AppointmentWindowsProblem {
  const key: unknown = webAppointmentWindowsError(windows);
  if (key === 'appt.windowsOverlap') return 'overlap';
  return key ? 'invalid' : null;
}

/**
 * A minute of the day as a clock time in the reader's language: 540 -> "9:00 AM"
 * ("9:00 a. m." in Spanish); 1440 -> "12:00 AM" (end of day). Record 14768:
 * through the app's formatter, so booking hours no longer write AM/PM in
 * every language and follow an organization's 24-hour clock.
 */
export function minuteLabel(minute: number, locale = 'en-US', formats?: OrganizationRegionalFormats | null): string {
  const wrapped = ((minute % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const at = new Date(Date.UTC(2026, 0, 1, Math.floor(wrapped / 60), wrapped % 60));
  // An organization on the 24-hour clock ends a day at 24:00, never 00:00.
  if (wrapped === 0 && minute === DAY_MINUTES && formats?.clock === 'h23') return '24:00';
  return mobileScreenFormatter(locale, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit', hour12: true }, formats).format(at).replace(/[\u00A0\u2009\u202F]/g, ' '); // zone-labelled: a weekly wall-clock minute; the hours card names the schedule's zone
}

/** Moves one end of a window by a step, staying inside the server's bounds. */
export function stepWindow(window: AppointmentWindow, edge: 'start' | 'end', direction: -1 | 1): AppointmentWindow {
  if (edge === 'start') {
    const startMinute = Math.min(LATEST_START, Math.max(0, window.startMinute + direction * WINDOW_STEP_MINUTES));
    return { ...window, startMinute };
  }
  const endMinute = Math.min(DAY_MINUTES, Math.max(EARLIEST_END, window.endMinute + direction * WINDOW_STEP_MINUTES));
  return { ...window, endMinute };
}

export function stepWeekday(window: AppointmentWindow, direction: -1 | 1): AppointmentWindow {
  return { ...window, weekday: (window.weekday + direction + 7) % 7 };
}

/** A new 9 AM-noon window on the first weekday (Monday first) that has none yet. */
export function nextNewWindow(windows: readonly AppointmentWindow[]): AppointmentWindow {
  const used = new Set(windows.map((window) => window.weekday));
  const weekday = [1, 2, 3, 4, 5, 6, 0].find((day) => !used.has(day)) ?? 1;
  return { weekday, startMinute: 540, endMinute: 720 };
}

export function sortWindows<T extends AppointmentWindow>(windows: readonly T[]): T[] {
  return [...windows].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);
}

/** The website's two-week span: today on the member's own group clock through 13 days later, so next week is always inside it. */
export function slotSearchSpan(now: Date, timeZone: string): { from: string; to: string } {
  const from = String(zoneDay(now, timeZone));
  return { from, to: String(addDays(from, 13)) };
}

// Open times are shown on the member's own group clock, with its label (#9446).
const plain = (value: string) => value.replace(/[\u00A0\u2009\u202F]/g, ' ');

export function zoneDayLabel(iso: string, timeZone: string, locale: string, formats?: OrganizationRegionalFormats | null): string {
  return plain(mobileScreenFormatter(locale, { timeZone, weekday: 'short', month: 'short', day: 'numeric' }, formats).format(new Date(iso)));
}

export function zoneTimeLabel(iso: string, timeZone: string, locale: string, formats?: OrganizationRegionalFormats | null): string {
  const at = new Date(iso);
  const time = mobileScreenFormatter(locale, { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }, formats).format(at); // zone-labelled: the zone's label follows
  return `${plain(time)} ${deviceTimeZoneLabel(at, timeZone) ?? zoneLabel(at, timeZone)}`;
}

/**
 * The calendar day an appointment starts on, on the same clock the card labels
 * it in (#9446), so "Today" agrees with the date the card paints.
 */
export function appointmentDay(value: string | number | Date, timeZone: string): string | null {
  return zoneDay(typeof value === 'string' ? parseDatabaseTimestamp(value) : value, timeZone);
}

// Booked rows carry no group zone of their own (#9446): both endpoints read on
// the reader's own group clock, as the open times do.
export function appointmentRangeLabel(startsAt: string, endsAt: string | null, timeZone: string, locale: string, formats?: OrganizationRegionalFormats | null): string | null {
  const start = parseDatabaseTimestamp(startsAt);
  if (!start) return null;
  const end = parseDatabaseTimestamp(endsAt);
  try {
    const date = mobileScreenFormatter(locale, { timeZone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }, formats);
    // Record 14768: the open-time choices' locale (plain es for Spanish on the
    // US profile or none), so a row and a choice spell the same "p. m.". A
    // real Intl formatter keeps formatRange ("10:00 – 10:30 a. m.").
    const clockLocale = locale.startsWith('es') && (!formats || formats.country === 'US') ? 'es' : locale;
    const clock = new Intl.DateTimeFormat(clockLocale, { timeZone, hour: 'numeric', minute: '2-digit', hourCycle: formats?.clock === 'h23' ? 'h23' : 'h12' }); // zone-labelled: labels appended below
    const startZone: string = zoneLabel(start, timeZone) ?? timeZone;
    const label = deviceTimeZoneLabel(start, timeZone) ?? startZone;
    const fullStamp = (value: Date, zone: string) => `${plain(date.format(value))}, ${plain(clock.format(value))} ${zone}`;
    if (!end || end <= start) return fullStamp(start, label);

    const endZone: string = zoneLabel(end, timeZone) ?? timeZone;
    if (startZone !== endZone) return `${fullStamp(start, startZone)} – ${fullStamp(end, endZone)}`;
    if (zoneDay(start, timeZone) !== zoneDay(end, timeZone)) return `${fullStamp(start, label)} – ${fullStamp(end, label)}`;

    // Older phone Intl engines do not provide formatRange. Keep both clock
    // times and print the day once there too.
    const times = clock.formatRange?.(start, end) ?? `${clock.format(start)} – ${clock.format(end)}`;
    return `${plain(date.format(start))}, ${plain(times)} ${label}`;
  } catch {
    return null; // swallow-ok: an engine without the zone's data; the card says the time is unavailable, never the phone's clock
  }
}

export type AppointmentSlot = { startsAt: string; stewardCount: number };

/** Open times grouped by their day on the member's own group clock, in server order. */
export function slotsByZoneDay(slots: readonly AppointmentSlot[], timeZone: string): { key: string; firstStartsAt: string; slots: AppointmentSlot[] }[] {
  const groups = new Map<string, { key: string; firstStartsAt: string; slots: AppointmentSlot[] }>();
  for (const slot of slots) {
    const key = zoneDay(slot.startsAt, timeZone) ?? slot.startsAt;
    const group = groups.get(key) ?? { key, firstStartsAt: slot.startsAt, slots: [] };
    group.slots.push(slot);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export const PLACE_MAX_LENGTH = 300;

/** book_appointment refuses an empty place or one over 300 characters. */
export function bookingPlaceProblem(place: string): 'missing' | 'long' | null {
  const clean = place.trim();
  if (!clean) return 'missing';
  return clean.length > PLACE_MAX_LENGTH ? 'long' : null;
}

// The booking RPC refuses for reasons another
// time cannot fix (the three-upcoming cap, a missing chapter, the sign-in
// check). Only a time that went away sends the member back to the times.
export type BookingRefusal = 'cap' | 'taken' | 'place' | 'chapter' | 'signin' | 'other';

export function bookingRefusal(error: unknown): BookingRefusal {
  const failure = (error ?? {}) as { code?: unknown; message?: unknown };
  const text = typeof failure.message === 'string' ? failure.message.toLowerCase() : '';
  if (failure.code === '42501') return 'signin';
  if (text.includes('upcoming appointments')) return 'cap';
  if (text.includes('no longer available') || text.includes('out of range')) return 'taken';
  if (text.includes('appointment place')) return 'place';
  if (text.includes('member chapter required')) return 'chapter';
  return 'other';
}

// Weekly windows are wall-clock minutes in the
// schedule's own saved zone (private.appointment_slots_for reads them there),
// so the card names that zone, never the phone's.
const SCHEDULE_ZONE_NAMES = {
  'America/New_York': 'Eastern time',
  'America/Detroit': 'Eastern time',
  'America/Chicago': 'Central time',
  'America/Denver': 'Mountain time',
  'America/Phoenix': 'Arizona time',
  'America/Los_Angeles': 'Pacific time',
  'America/Anchorage': 'Alaska time',
  'Pacific/Honolulu': 'Hawaii time',
} satisfies Record<string, NativeUiKey>;
export type ScheduleZoneName = typeof SCHEDULE_ZONE_NAMES[keyof typeof SCHEDULE_ZONE_NAMES];

export function scheduleZoneName(zone: string): ScheduleZoneName | null {
  return Object.hasOwn(SCHEDULE_ZONE_NAMES, zone) ? SCHEDULE_ZONE_NAMES[zone as keyof typeof SCHEDULE_ZONE_NAMES] : null;
}

/**
 * Record 14771: the phone offers Cancel only on an appointment the person
 * booked themselves, still confirmed and not yet started, as the website's
 * Upcoming list does. cancel_appointment re-checks every rule on the server.
 */
export function canCancelOwnAppointment(
  item: { id: string; status: string; startsAt: string },
  ownIDs: ReadonlySet<string>,
  now: number,
): boolean {
  if (!ownIDs.has(item.id) || item.status !== 'confirmed') return false;
  const start = Date.parse(item.startsAt);
  return Number.isFinite(start) && start > now;
}

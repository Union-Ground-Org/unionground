import { regionalDateTimeFormat } from '../../../../src/lib/regionalFormats.js';
import { formatZoneInstant, zoneDay, zoneLabel } from '../../../../src/lib/zoneTime.js';
import { parseDatabaseTimestamp } from './evidenceTimestamp';
import type { NativeLanguage } from './nativeUiCopy';
import type { OrganizationRegionalFormats } from './organizationRegionalFormats';

// UX-UNIONGROUND-TIMES-SHOWN-WITHOUT-A-ZONE-AND-IN-SEVERAL-FORMATS-20261122
// (#9530): the times on the phone's Messages inbox and private conversations.
// They are read on the reader's delivered group clock (the zone the caller
// passes), in the app language and the organization's date order and clock,
// never on the device's clock or in the device's language. A time names its
// zone; a day keeps its year.
type Formats = OrganizationRegionalFormats | null | undefined;

const instant = (value: unknown): Date | null => value instanceof Date
  ? (Number.isFinite(value.getTime()) ? value : null)
  : parseDatabaseTimestamp(value);
const tidy = (text: string) => text.replace(/[  ]/gu, ' ');

// UX-UNIONGROUND-APPS-MOTION-LEFTOVERS-20261209 (#13510, item b): Hermes on
// Android builds every Intl.DateTimeFormat through ICU, about a millisecond
// apiece, and the Messages inbox formats one time per row (304 rows for the
// demo President) on every render, a tab switch included: 310 to 430 ms of
// each switch on a Pixel 10a. Every formatter here names its zone, so one per
// language, zone, organization format and shape is built once and reused.
type Shape = 'day' | 'clock' | 'monthDay' | 'monthDayYear';
const SHAPES: Record<Shape, Intl.DateTimeFormatOptions> = {
  day: { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' },
  clock: { hour: 'numeric', minute: '2-digit' }, // zone-labelled: messageClock puts the zone's label after it
  monthDay: { month: 'short', day: 'numeric' },
  monthDayYear: { month: 'short', day: 'numeric', year: 'numeric' },
};
const formatters = new Map<string, Pick<Intl.DateTimeFormat, 'format'>>();
function formatter(language: NativeLanguage, zone: string, formats: Formats, shape: Shape): Pick<Intl.DateTimeFormat, 'format'> {
  // regionalDateTimeFormat reads only these three of the organization's formats.
  const key = [language, zone, formats ? `${formats.country}/${formats.dateOrder}/${formats.clock}` : '', shape].join('\n');
  let made = formatters.get(key);
  if (!made) {
    made = regionalDateTimeFormat(language, { timeZone: zone, ...SHAPES[shape] }, formats ?? null);
    formatters.set(key, made);
  }
  return made;
}

// "Nov 23, 2026, 9:15 PM PST": a moment that stands on its own.
export function messageMoment(value: unknown, language: NativeLanguage, zone: string, formats?: Formats): string | null {
  return formatZoneInstant(instant(value), language, zone, formats ?? null);
}

// "Mon, Nov 23, 2026": the day a run of messages was sent, on the zone's calendar.
export function messageDay(value: unknown, language: NativeLanguage, zone: string, formats?: Formats): string | null {
  const at = instant(value);
  if (!at) return null;
  return tidy(formatter(language, zone, formats, 'day').format(at));
}

// "9:15 PM PST": a message's time under its day divider.
export function messageClock(value: unknown, language: NativeLanguage, zone: string, formats?: Formats): string | null {
  const at = instant(value);
  if (!at) return null;
  const clock = formatter(language, zone, formats, 'clock').format(at); // zone-labelled: the zone's label follows
  return `${tidy(clock)} ${zoneLabel(at, zone)}`;
}

// An inbox row: the time with its zone for a message from the zone's today,
// the month and day for one from earlier this year, and the year too before that.
export function inboxTime(value: unknown, language: NativeLanguage, zone: string, formats?: Formats, now: Date = new Date()): string | null {
  const at = instant(value);
  if (!at) return null;
  const day = zoneDay(at, zone);
  const today = zoneDay(now, zone);
  if (day === today) return messageClock(at, language, zone, formats);
  const shape = day?.slice(0, 4) === today?.slice(0, 4) ? 'monthDay' : 'monthDayYear';
  return tidy(formatter(language, zone, formats, shape).format(at));
}

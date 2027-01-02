// BUG-UG-NATIVE-EVIDENCE-ROWS-RAW-UPDATED-TIMESTAMP-20261103: the
// native staff record lists (Casework, Forms, Rights, Chapter documents,
// Campaigns) printed the database value after "Updated", for example
// "Updated 2026-11-03T07:57:41.22431+00:00". The meta line now reads as a date
// and time on the reader's own group clock, with its zone (#9446). The caller
// names that clock: nothing here falls back to one zone or to the phone's.

import { formatZoneInstant, zoneLabel } from '../../../../src/lib/zoneTime.js';
import { mobileScreenFormatter, type OrganizationRegionalFormats } from './organizationRegionalFormats';

import { nativeUiText, type NativeLanguage } from './nativeUiCopy';

// Postgres timestamps carry microseconds and may arrive with a space for the
// "T" or a bare "+00" offset. Engines differ on parsing those, so the value is
// brought to the plain ISO-8601 shape every engine reads before it is parsed.
export function parseDatabaseTimestamp(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const iso = value.trim()
    .replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, '$1T$2')
    .replace(/(\.\d{3})\d+/, '$1')
    .replace(/([+-]\d{2})$/, '$1:00');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso)) return null;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date : null;
}

// Newer ICU puts a narrow no-break space (U+202F) before AM/PM, and some
// builds a no-break space (U+00A0); the meta line uses plain spaces.
function plainSpaces(text: string): string {
  return text.replace(/[\u202F\u00A0]/g, ' ');
}

// BUG-UG-NATIVE-CHAPTER-RECORD-DATE-WITHOUT-TIME-ZONE-20261103: My
// chapter printed its records, briefings and document "Updated" lines through
// toLocaleString(), so a record read "11/2/2026, 5:00:00 pm" in the phone's own
// zone and an unreadable value surfaced raw. My chapter and the "Updated" lines
// of #6872's family share this format: "Nov 2, 2026 · 5:00 PM ET".
// Null means the value is missing or unreadable; each caller names its own
// plain fallback. Record 15626: every Spanish stamp here reads day first with
// "p. m." on both phones; on an iPhone es-US put the month first ("ago 3, 2026").
export function zoneDateTime(value: unknown, timeZone: string, locale: string = 'en-US', formats?: OrganizationRegionalFormats | null): string | null {
  const date = parseDatabaseTimestamp(value);
  if (!date) return null;
  // The formatters are built per call, inside the guard: a Hermes build
  // without the zone's data throws on construction, and a row must fall back
  // to its unavailable line rather than fail the whole list.
  try {
    const day = mobileScreenFormatter(locale, { timeZone, month: 'short', day: 'numeric', year: 'numeric' }, formats).format(date);
    const time = mobileScreenFormatter(locale, { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }, formats).format(date); // zone-labelled: the zone's label follows
    return `${plainSpaces(day)} · ${plainSpaces(time)} ${deviceTimeZoneLabel(date, timeZone) ?? zoneLabel(date, timeZone)}`;
  } catch {
    return null; // swallow-ok: each caller says the time is unavailable
  }
}

// A full-year date and time with its zone, "Nov 2, 2026, 5:00 PM EST", on the
// clock the caller names. Null means the value is missing or unreadable.
export function groupMoment(value: unknown, timeZone: string, locale?: string, formats?: OrganizationRegionalFormats | null): string | null {
  return formatZoneInstant(parseDatabaseTimestamp(value), locale?.startsWith('es') ? 'es' : 'en', timeZone, formats);
}

export function formatBallotClosingTime(value: string | number | null, language: 'en' | 'es', timeZone: string, closed = false): string | null {
  const instant = typeof value === 'number' ? value : parseDatabaseTimestamp(value)?.getTime() ?? null;
  // A ballot stopped early has no recorded closing time in this field.
  if (closed && instant !== null && instant > Date.now()) return null;
  try {
    return formatZoneInstant(instant, language, timeZone);
  } catch { // swallow-ok: Voting and Search can still show the ballot status when the engine lacks the zone
    return null;
  }
}

export function deviceTimeZoneLabel(date: Date, timeZone?: string): string | null {
  if (!Number.isFinite(date.getTime())) return null;
  const nameStyles: NonNullable<Intl.DateTimeFormatOptions['timeZoneName']>[] = ['shortGeneric', 'short'];
  for (const timeZoneName of nameStyles) {
    try {
      const label = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName })
        .formatToParts(date).find((part) => part.type === 'timeZoneName')?.value;
      if (label === 'EST' || label === 'EDT') return 'ET'; // fixed-zone: these are formatter results, not a selected zone
      // Hermes on an iPhone answers a bare GMT for Tokyo or Berlin (#9446): the
      // shared label then gives the offset of that zone.
      if (timeZone && label && /^(?:GMT|UTC)$/u.test(label)) return zoneLabel(date, timeZone);
      if (label) return label;
    } catch {
      // swallow-ok: older native Intl can reject a generic name but still supply a short one.
      continue;
    }
  }
  return null;
}

// BUG-UG-NATIVE-WORKLOAD-HISTORY-SHOWS-EACH-LOG-ONE-DAY-EARLY-20261118
// (#9163): the Workload log history and the Reports cards read a date with no
// time (a workload log's logged_on, such as 2026-11-18) as midnight UTC, so a
// phone behind UTC showed the evening before (11/17/2026). A date with no time
// is that calendar day wherever the phone is, so it is read at the phone's own
// noon; a timestamp keeps its instant. Both print in the phone's own words, as
// the history always did.
const CALENDAR_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function deviceDay(value: string | null | undefined): Date | null {
  // A missing endpoint (null or undefined) is skipped, as the old range did.
  if (typeof value !== 'string') return null;
  const day = CALENDAR_DAY.exec(value.trim());
  if (!day) return parseDatabaseTimestamp(value);
  const [year, month, date] = [Number(day[1]), Number(day[2]), Number(day[3])];
  const noon = new Date(year, month - 1, date, 12);
  return noon.getFullYear() === year && noon.getMonth() === month - 1 && noon.getDate() === date ? noon : null;
}

const DAY_FIELDS: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' };

export function deviceCalendarDay(
  value: string | null | undefined,
  locale?: string,
  options?: { dateOnly: boolean; regionalFormats?: OrganizationRegionalFormats | null },
): string | null {
  if (options?.dateOnly) {
    const match = typeof value === 'string' ? CALENDAR_DAY.exec(value.trim()) : null;
    if (!match) return null;
    const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (year < 1) return null;
    const day = new Date(0);
    day.setUTCFullYear(year, month - 1, date);
    if (day.getUTCFullYear() !== year || day.getUTCMonth() !== month - 1 || day.getUTCDate() !== date) return null;
    // The value is a calendar day, so even a day skipped in the device zone must print as written.
    return plainSpaces(mobileScreenFormatter(locale, { ...DAY_FIELDS, timeZone: 'UTC' }, options.regionalFormats).format(day));
  }
  const day = deviceDay(value);
  return day ? plainSpaces(mobileScreenFormatter(locale, DAY_FIELDS, options?.regionalFormats).format(day)) : null;
}

// "Nov 2, 2026 – Nov 18, 2026" from the oldest to the newest readable value;
// empty when none is readable. A null or undefined value is skipped.
export function deviceDayRange(values: readonly (string | null | undefined)[], locale?: string): string {
  const sorted = values.flatMap((value) => deviceDay(value) ?? []).sort((left, right) => left.getTime() - right.getTime());
  if (!sorted.length) return '';
  const formatter = mobileScreenFormatter(locale, DAY_FIELDS);
  const format = (day: Date) => plainSpaces(formatter.format(day));
  return `${format(sorted[0]!)} – ${format(sorted[sorted.length - 1]!)}`;
}

// Campaign closing times, including ballot campaigns, and surveys use the
// phone clock. Voting cards and Search ballot rows use the group clock.
export function deviceDateTime(value: unknown, locale?: 'en-US' | 'es-US'): string | null {
  const date = parseDatabaseTimestamp(value);
  return date ? plainSpaces(date.toLocaleString(locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })) : null;
}

export function evidenceUpdatedMeta(value: unknown, timeZone: string, language: NativeLanguage = 'en'): string {
  const t = nativeUiText(language);
  const stamp = zoneDateTime(value, timeZone, language === 'es' ? 'es-US' : 'en-US');
  return stamp ? t('Updated {stamp}', { stamp }) : t('Update time unavailable');
}

// Be heard listed each report with its raw created_at value
// (REQ-UNIONGROUND-LOVABLE-AUDIT-NATIVE-FIXES-BALLOT-FIRST-20261103); it reads
// as the same date and time as the "Updated" lines.
export function sentMeta(value: unknown, timeZone: string, language: NativeLanguage = 'en'): string {
  const t = nativeUiText(language);
  const stamp = zoneDateTime(value, timeZone, language === 'es' ? 'es-US' : 'en-US');
  return stamp ? t('Sent {stamp}', { stamp }) : t('Send time unavailable');
}

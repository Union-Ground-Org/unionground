import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { regionalDateTimeFormat, regionalLocaleFor } from '../../../../src/lib/regionalFormats.js';
import { dateTimeFormatCore } from '../../../../src/lib/i18n/format.js';
import type { NativeLanguage } from './nativeUiCopy';

export type OrganizationRegionalFormats = {
  country: string;
  dateOrder: 'MDY' | 'DMY' | 'YMD';
  clock: 'h12' | 'h23';
  weekStart: number;
  weekendDays: number[];
};

export function readOrganizationRegionalFormats(value: unknown): OrganizationRegionalFormats | null {
  if (!value || typeof value !== 'object') return null;
  const { country, dateOrder, clock, weekStart, weekendDays } = value as Partial<OrganizationRegionalFormats>;
  const weekday = (day: unknown): day is number => typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 7;
  if (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country) ||
    (dateOrder !== 'MDY' && dateOrder !== 'DMY' && dateOrder !== 'YMD') ||
    (clock !== 'h12' && clock !== 'h23') || !weekday(weekStart) ||
    !Array.isArray(weekendDays) || weekendDays.length > 6 || !weekendDays.every(weekday) ||
    new Set(weekendDays).size !== weekendDays.length) return null;
  return { country, dateOrder, clock, weekStart, weekendDays };
}

export function mobileRegionalFormatter(
  locale: string | undefined, options: Intl.DateTimeFormatOptions,
  formats?: OrganizationRegionalFormats | null,
): Pick<Intl.DateTimeFormat, 'format'> {
  if (!formats) return new Intl.DateTimeFormat(locale, options);
  // hour12 wins over hourCycle in Intl. Remove the caller's legacy default
  // when the organization has chosen a clock.
  const fields = { ...options };
  delete fields.hour12;
  return regionalDateTimeFormat(locale?.startsWith('es') ? 'es' : 'en', fields, formats);
}

// Record 14768: the case and booking screens' dates and clock. Spanish with no
// organization profile takes the shared core (plain es on the 12-hour clock),
// exactly as with the default US profile, so a screen never mixes es-US's
// month-first iPhone dates and "p.m." with the core's "20 dic 2026" and
// "p. m.". Not for zone-named stamps: plain es names zones "GMT-5".
export function mobileScreenFormatter(
  locale: string | undefined, options: Intl.DateTimeFormatOptions,
  formats?: OrganizationRegionalFormats | null,
): Pick<Intl.DateTimeFormat, 'format'> {
  if (formats || !locale?.startsWith('es') || options.timeZoneName) return mobileRegionalFormatter(locale, options, formats);
  // hour12 wins over the core's hourCycle, and plain es (a 24-hour locale)
  // may resolve hour12 to h11 on a phone engine ("0:00 p. m." at noon).
  const fields = { ...options };
  delete fields.hour12;
  return dateTimeFormatCore('es', fields);
}

// Record 15653: "3 ago" or "Aug 3", the short day the Home cards write. On an
// iPhone es-US put the month first ("ago 3").
export function mobileShortDay(date: Date, locale: string): string {
  return mobileScreenFormatter(locale, { month: 'short', day: 'numeric' }).format(date);
}

export function mobileRegionalDeadline(
  date: Date | null, language: NativeLanguage, zone: string, formats?: OrganizationRegionalFormats | null,
): string | null {
  return formatZoneInstant(date, language, zone, formats);
}

export function mobileRegionalLocale(language: NativeLanguage, formats?: OrganizationRegionalFormats | null): string {
  return formats && formats.country !== 'US' ? regionalLocaleFor(language, formats) : language === 'es' ? 'es-US' : 'en-US';
}

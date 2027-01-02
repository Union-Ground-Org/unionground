import { describe, expect, it, vi } from 'vitest';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';
import { mobileRegionalFormatter, mobileRegionalLocale, mobileScreenFormatter, mobileShortDay, readOrganizationRegionalFormats } from './organizationRegionalFormats';

describe('mobile organization regional formats', () => {
  it('formats the same moment for the US and UK and keeps the native default locale', () => {
    const date = new Date('2026-11-22T17:05:00Z');
    const gb = readOrganizationRegionalFormats({ country: 'GB', dateOrder: 'DMY', clock: 'h23', weekStart: 1, weekendDays: [6,7] });
    const options: Intl.DateTimeFormatOptions = { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: '2-digit' };
    expect(mobileRegionalFormatter('en-US', options).format(date)).toBe('11/22/2026, 5:05 PM');
    expect(mobileRegionalFormatter('en-GB', options, gb).format(date)).toBe('22/11/2026, 17:05');
    expect(mobileRegionalLocale('es', null)).toBe('es-US');
    expect(readOrganizationRegionalFormats({ ...gb, weekendDays: [6,6] })).toBeNull();
  });

  // Record 14768: on the case and booking screens, Spanish with no
  // organization profile reads exactly as with the default US profile: day
  // before month and one "p. m.". es-US spelled "p.m." beside "p. m." on one
  // screen, and put the month first on iPhone. Zone-named stamps keep es-US
  // (plain es names zones "GMT-5"), so the app-wide formatter is unchanged.
  it('formats the issue and booking screens\' Spanish with no profile exactly as with the default US profile', () => {
    const us = readOrganizationRegionalFormats({ country: 'US', dateOrder: 'MDY', clock: 'h12', weekStart: 7, weekendDays: [6, 7] });
    const date = new Date('2026-12-20T20:15:00Z');
    for (const options of [
      { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' },
      { timeZone: 'UTC', hour: 'numeric', minute: '2-digit', hour12: true },
      { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' },
    ] satisfies Intl.DateTimeFormatOptions[]) {
      expect(mobileScreenFormatter(mobileRegionalLocale('es', null), options).format(date)).toBe(mobileScreenFormatter(mobileRegionalLocale('es', us), options, us).format(date));
    }
    expect(mobileScreenFormatter('es-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit', hour12: true }).format(date).replace(/\s/gu, ' ')).toBe('8:15 p. m.');
    expect(mobileScreenFormatter('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit', hour12: true }).format(date).replace(/\s/gu, ' ')).toBe('8:15 PM');
    const zoned = { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' } satisfies Intl.DateTimeFormatOptions;
    expect(mobileScreenFormatter('es-US', zoned).format(date)).toBe(mobileRegionalFormatter('es-US', zoned).format(date));
    expect(mobileRegionalFormatter('es-US', zoned).format(date)).toContain('EST');
    // The core's 12-hour cycle holds even when a caller asks for hour12.
    const spy = vi.spyOn(Intl, 'DateTimeFormat');
    try {
      mobileScreenFormatter('es-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit', hour12: true });
      expect(spy.mock.calls.at(-1)?.[1]).not.toHaveProperty('hour12');
      expect(spy.mock.calls.at(-1)?.[1]).toMatchObject({ hourCycle: 'h12' });
    } finally {
      spy.mockRestore();
    }
  });

  it('writes the short day on Home day first in Spanish on an iPhone (#15653)', () => {
    writeSpanishDatesAsAnIphone();
    try {
      const day = new Date('2026-08-03T12:00:00');
      expect(mobileShortDay(day, 'es-US')).toBe('3 ago');
      expect(mobileShortDay(day, 'en-US')).toBe('Aug 3');
      expect(mobileShortDay(day, 'en-GB')).toBe('3 Aug');
    } finally {
      vi.restoreAllMocks();
    }
  });
});

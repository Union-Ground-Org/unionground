import { describe, expect, it } from 'vitest';
import { inboxTime, messageClock, messageDay, messageMoment } from './messageTimes';
import type { NativeLanguage } from './nativeUiCopy';
import type { OrganizationRegionalFormats } from './organizationRegionalFormats';

// #9530: phone Messages times read on the reader's group clock, with the zone
// named and the year kept, in the app language.
const sent = '2026-11-24T05:15:00Z'; // Nov 24 on the East Coast, still Nov 23 in Los Angeles
const pacific = 'America/Los_Angeles';
const eastern = 'America/New_York'; // fixed-zone: a second group clock for the comparison
const dayFirst: OrganizationRegionalFormats = { country: 'GB', dateOrder: 'DMY', clock: 'h23', weekStart: 1, weekendDays: [6, 7] };

describe('phone message times', () => {
  it.each<[NativeLanguage, string, string, string, string]>([
    ['en', pacific, 'Nov 23, 2026, 9:15 PM PST', 'Mon, Nov 23, 2026', '9:15 PM PST'],
    ['es', pacific, '23 nov 2026, 9:15 p. m. PST', 'lun, 23 nov 2026', '9:15 p. m. PST'],
    ['en', eastern, 'Nov 24, 2026, 12:15 AM EST', 'Tue, Nov 24, 2026', '12:15 AM EST'],
  ])('reads %s on %s', (language, zone, moment, day, clock) => {
    expect(messageMoment(sent, language, zone)).toBe(moment);
    expect(messageDay(sent, language, zone)).toBe(day);
    expect(messageClock(sent, language, zone)).toBe(clock);
  });

  it('follows the organization date order and clock', () => {
    expect(messageDay(sent, 'en', pacific, dayFirst)).toBe('Mon, 23 Nov 2026');
    expect(messageClock(sent, 'en', pacific, dayFirst)).toBe('21:15 PST');
  });

  it('accepts database timestamps and refuses unreadable values', () => {
    expect(messageClock('2026-11-24 05:15:00.123456+00', 'en', pacific)).toBe('9:15 PM PST');
    for (const value of [null, '', 'soon', 42, new Date(Number.NaN)]) {
      expect(messageMoment(value, 'en', pacific)).toBeNull();
      expect(messageDay(value, 'en', pacific)).toBeNull();
      expect(messageClock(value, 'en', pacific)).toBeNull();
      expect(inboxTime(value, 'en', pacific)).toBeNull();
    }
  });

  it('shows an inbox row as a clock today, a date this year and a dated year before', () => {
    const now = new Date('2026-11-24T06:00:00Z'); // Nov 23 in Los Angeles, Nov 24 in New York
    expect(inboxTime(new Date(sent), 'en', pacific, null, now)).toBe('9:15 PM PST');
    expect(inboxTime(new Date(sent), 'es', pacific, null, now)).toBe('9:15 p. m. PST');
    expect(inboxTime(new Date('2026-11-23T04:00:00Z'), 'en', pacific, null, now)).toBe('Nov 22');
    expect(inboxTime(new Date('2026-11-23T04:00:00Z'), 'es', pacific, null, now)).toBe('22 nov');
    expect(inboxTime(new Date('2025-12-31T23:00:00Z'), 'en', pacific, null, now)).toBe('Dec 31, 2025');
    expect(inboxTime(new Date('2025-12-31T23:00:00Z'), 'es', pacific, null, now)).toBe('31 dic 2025');
    // The same message is yesterday on the East Coast clock.
    expect(inboxTime(new Date('2026-11-24T04:00:00Z'), 'en', eastern, null, new Date('2026-11-25T06:00:00Z'))).toBe('Nov 23');
  });

  // #13510 (b): Hermes on Android builds each Intl.DateTimeFormat through ICU,
  // and the inbox formats one time per row on every render. A whole inbox
  // builds each formatter once, and the reused one answers the same text.
  it('builds each formatter once for a whole inbox', () => {
    const chicago = 'America/Chicago'; // a zone no other case here reads, so nothing is cached yet
    const now = new Date('2026-11-24T18:00:00Z');
    const rows = Array.from({ length: 300 }, (_, index) => new Date(Date.UTC(2026, 10, 24, 17) - index * 3 * 3_600_000));
    const Real = Intl.DateTimeFormat;
    let built = 0;
    class Counting extends Real {
      constructor(...args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
        super(...args);
        built += 1;
      }
    }
    Object.defineProperty(Intl, 'DateTimeFormat', { value: Counting, configurable: true, writable: true });
    try {
      const first = rows.map((at) => inboxTime(at, 'en', chicago, dayFirst, now));
      const second = rows.map((at) => inboxTime(at, 'en', chicago, dayFirst, now));
      expect(second).toEqual(first);
      expect(first[0]).toBe('11:00 CST');
      expect(first[8]).toBe('23 Nov');
      // The day key, the zone label, the clock and the month-and-day shape.
      expect(built).toBeGreaterThan(0);
      expect(built).toBeLessThanOrEqual(4);
    } finally {
      Object.defineProperty(Intl, 'DateTimeFormat', { value: Real, configurable: true, writable: true });
    }
  });
});

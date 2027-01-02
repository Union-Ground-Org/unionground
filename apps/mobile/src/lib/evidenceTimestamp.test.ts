import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';
import { deviceCalendarDay, deviceDayRange, deviceTimeZoneLabel, zoneDateTime, evidenceUpdatedMeta, groupMoment, parseDatabaseTimestamp, sentMeta } from './evidenceTimestamp';
import { nativeUiText } from './nativeUiCopy';
import { zoneLabel } from '../../../../src/lib/zoneTime.js';

// The shared zone module keeps its formatters: made here, before a test replaces Intl.
zoneLabel(new Date(), 'America/New_York');

// BUG-UNIONGROUND-NATIVE-EVIDENCE-ROWS-RAW-UPDATED-TIMESTAMP-20261103.
it('uses Spanish for unreadable evidence and sent timestamps', () => {
  expect(evidenceUpdatedMeta(null, 'America/New_York', 'es')).toBe('Hora de actualización no disponible');
  expect(sentMeta(null, 'America/New_York', 'es')).toBe('Hora de envío no disponible');
  expect(sentMeta(null, 'America/New_York')).toBe('Send time unavailable');
});

describe('evidenceUpdatedMeta', () => {
  it('reads the reported Issue work value as an Eastern date and time', () => {
    expect(evidenceUpdatedMeta('2026-11-03T07:57:41.22431+00:00', 'America/New_York')).toBe('Updated Nov 3, 2026 · 2:57 AM ET');
  });

  it('follows daylight saving time', () => {
    expect(evidenceUpdatedMeta('2026-07-04T16:05:00Z', 'America/New_York')).toBe('Updated Jul 4, 2026 · 12:05 PM ET');
    expect(evidenceUpdatedMeta('2026-01-15T16:05:00Z', 'America/New_York')).toBe('Updated Jan 15, 2026 · 11:05 AM ET');
  });

  it('accepts the other shapes Postgres timestamps arrive in', () => {
    const expected = 'Updated Nov 3, 2026 · 2:57 AM ET';
    expect(evidenceUpdatedMeta('2026-11-03 07:57:41.22431+00', 'America/New_York')).toBe(expected);
    expect(evidenceUpdatedMeta('2026-11-03T07:57:41+00:00', 'America/New_York')).toBe(expected);
    expect(evidenceUpdatedMeta('2026-11-03T02:57:41.5-05:00', 'America/New_York')).toBe(expected);
    expect(evidenceUpdatedMeta(' 2026-11-03T07:57:41.224319Z ', 'America/New_York')).toBe(expected);
  });

  it('never prints a missing or unreadable value', () => {
    for (const value of [null, undefined, '', 'yesterday', '2026-11-03', '2026-13-40T99:99:00Z', 42, {}]) {
      expect(evidenceUpdatedMeta(value, 'America/New_York')).toBe('Update time unavailable');
    }
  });
});

describe('evidenceUpdatedMeta on engines with other Intl data', () => {
  const RealDateTimeFormat = Intl.DateTimeFormat;
  // A real formatter whose format() answers from the given function.
  function formatterReturning(format: () => string): Intl.DateTimeFormat {
    const formatter = new RealDateTimeFormat('en-US');
    Object.defineProperty(formatter, 'format', { value: format });
    return formatter;
  }
  afterEach(() => { vi.restoreAllMocks(); });

  it('falls back to the unavailable line when the Eastern formatter throws', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function () { throw new RangeError('Invalid time zone specified: America/New_York'); });
    expect(evidenceUpdatedMeta('2026-11-03T07:57:41.22431+00:00', 'America/New_York')).toBe('Update time unavailable');
  });

  it('falls back when formatting itself throws', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function () { return formatterReturning(() => { throw new RangeError('format'); }); });
    expect(evidenceUpdatedMeta('2026-11-03T07:57:41.22431+00:00', 'America/New_York')).toBe('Update time unavailable');
  });

  it('prints plain spaces where ICU emits a narrow or regular no-break space', () => {
    const outputs = ['Nov\u00A03, 2026', '2:57\u202FAM'];
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function () { return formatterReturning(() => outputs.shift() ?? ''); });
    const meta = evidenceUpdatedMeta('2026-11-03T07:57:41.22431+00:00', 'America/New_York');
    expect(meta).toBe('Updated Nov 3, 2026 · 2:57 AM EST');
    expect(meta).not.toMatch(/[\u202F\u00A0]/);
  });
});

describe('parseDatabaseTimestamp', () => {
  it('keeps milliseconds and drops only the digits past them', () => {
    expect(parseDatabaseTimestamp('2026-11-03T07:57:41.22431+00:00')?.toISOString()).toBe('2026-11-03T07:57:41.224Z');
  });

  it('refuses values that are not timestamps', () => {
    expect(parseDatabaseTimestamp('not a date')).toBeNull();
    expect(parseDatabaseTimestamp(1730620661000)).toBeNull();
  });
});

// BUG-UNIONGROUND-NATIVE-CHAPTER-RECORD-DATE-WITHOUT-TIME-ZONE-20261103.
describe('zoneDateTime', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('reads the reported campaign record as an Eastern date and time without seconds', () => {
    expect(zoneDateTime('2026-11-02 22:00:00+00', 'America/New_York')).toBe('Nov 2, 2026 · 5:00 PM ET');
    expect(zoneDateTime('2026-11-02T22:00:00.123456+00:00', 'America/New_York')).toBe('Nov 2, 2026 · 5:00 PM ET');
  });

  it('prints the same words whatever zone the phone is set to', () => {
    for (const zone of ['America/Los_Angeles', 'Asia/Tokyo', 'UTC']) {
      vi.stubEnv('TZ', zone);
      expect(new Date('2026-11-02T22:00:00Z').getTimezoneOffset()).not.toBe(300);
      expect(zoneDateTime('2026-11-02T22:00:00Z', 'America/New_York')).toBe('Nov 2, 2026 · 5:00 PM ET');
    }
  });

  it('names the Spanish month and day period for Spanish readers', () => {
    expect(zoneDateTime('2026-11-02T22:00:00Z', 'America/New_York', 'es-US')).toBe('2 nov 2026 · 5:00 p. m. ET');
  });

  it('returns null for a missing or unreadable value so callers show their fallback', () => {
    for (const value of [null, undefined, '', 'Invalid Date', 'yesterday', '2026-11-02', 42]) {
      expect(zoneDateTime(value, 'America/New_York')).toBeNull();
    }
  });

  it('returns null when the Eastern formatter is unavailable', () => {
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function () { throw new RangeError('Invalid time zone specified: America/New_York'); });
    expect(zoneDateTime('2026-11-02T22:00:00Z', 'America/New_York')).toBeNull();
  });
});

// #9446: an iPhone's engine can answer a bare "GMT" for a zone that is nine hours away.
it('labels a zone with its offset when the engine answers a bare GMT', () => {
  const real = Intl.DateTimeFormat.prototype.formatToParts;
  const parts = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockImplementation(function bare(this: Intl.DateTimeFormat, at) {
    return real.call(this, at).map((part) => (part.type === 'timeZoneName' ? { ...part, value: 'GMT' } : part));
  });
  try {
    expect(deviceTimeZoneLabel(new Date('2026-11-18T14:00:00Z'), 'Asia/Tokyo')).toBe('GMT+9');
    expect(deviceTimeZoneLabel(new Date('2026-11-18T14:00:00Z'), 'Europe/London')).toBe('GMT');
  } finally { parts.mockRestore(); }
});

describe('groupMoment', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it('shows the instant on the clock it is given, not the phone’s, in the reader’s language', () => {
    vi.stubEnv('TZ', 'Asia/Tokyo');
    const value = '2026-11-02 22:00:00.123456+00';
    expect(groupMoment(value, 'America/Los_Angeles', 'en-US')).toBe('Nov 2, 2026, 2:00 PM PST');
    expect(groupMoment(value, 'America/Los_Angeles', 'es-US')).toBe('2 nov 2026, 2:00 p. m. PST');
  });

  it('returns null instead of the raw value or Invalid Date', () => {
    for (const value of [null, undefined, '', 'Invalid Date', 'yesterday', 42]) {
      expect(groupMoment(value, 'America/New_York')).toBeNull();
    }
  });

  it('shows a readable zone on reminders, including dates on either side of a clock change', () => {
    vi.stubEnv('TZ', 'America/New_York');
    expect(deviceTimeZoneLabel(new Date('2026-07-01T14:00:00Z'))).toBe('ET');
    expect(deviceTimeZoneLabel(new Date('2026-11-18T14:00:00Z'))).toBe('ET');
    vi.stubEnv('TZ', 'America/Los_Angeles');
    expect(deviceTimeZoneLabel(new Date('2026-11-18T14:00:00Z'))).toBe('PT');
    expect(deviceTimeZoneLabel(new Date('bad'))).toBeNull();
  });

  it('can still label a reminder when native Intl only supplies short zone names', () => {
    const original = Intl.DateTimeFormat;
    const formatter = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locale, options) {
      if (options?.timeZoneName === 'shortGeneric') throw new RangeError('Generic time-zone name unsupported');
      return new original(locale, options);
    });
    try {
      expect(deviceTimeZoneLabel(new Date('2026-11-18T14:00:00Z'), 'America/New_York')).toBe('ET');
      expect(formatter).toHaveBeenCalledTimes(2);
    } finally {
      formatter.mockRestore();
    }
  });
});

// Record 15626: on an iPhone es-US writes the month first ("ago 3, 2026").
describe('Spanish stamps on an iPhone', () => {
  beforeEach(() => {
    vi.stubEnv('TZ', 'America/New_York');
    writeSpanishDatesAsAnIphone();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  const value = '2026-08-03T16:31:00.123456+00:00';

  it('stands in for an iPhone, whose es-US writes the month first', () => {
    const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
    expect(new Intl.DateTimeFormat('es-US', options).format(new Date(value))).toBe('ago 3, 2026');
    expect(new Date(value).toLocaleDateString('es-US', options)).toBe('ago 3, 2026');
  });

  it('writes every shared stamp day first', () => {
    expect(groupMoment(value, 'America/New_York', 'es-US')).toBe('3 ago 2026, 12:31 p. m. EDT');
    expect(zoneDateTime(value, 'America/New_York', 'es-US')).toBe('3 ago 2026 · 12:31 p. m. ET');
    expect(evidenceUpdatedMeta(value, 'America/New_York', 'es')).toBe('Actualizado: 3 ago 2026 · 12:31 p. m. ET');
    expect(sentMeta(value, 'America/New_York', 'es')).toContain('3 ago 2026 · 12:31 p. m. ET');
    expect(deviceCalendarDay('2026-08-03', 'es-US')).toBe('3 ago 2026');
    expect(deviceCalendarDay('2026-08-03', 'es-US', { dateOnly: true })).toBe('3 ago 2026');
    expect(deviceDayRange(['2026-08-03', '2026-08-10'], 'es-US')).toBe('3 ago 2026 – 10 ago 2026');
  });

  it('leaves English as it was', () => {
    expect(groupMoment(value, 'America/New_York', 'en-US')).toBe('Aug 3, 2026, 12:31 PM EDT');
    expect(zoneDateTime(value, 'America/New_York', 'en-US')).toBe('Aug 3, 2026 · 12:31 PM ET');
    expect(deviceCalendarDay('2026-08-03', 'en-US')).toBe('Aug 3, 2026');
    expect(deviceDayRange(['2026-08-03', '2026-08-10'], 'en-US')).toBe('Aug 3, 2026 – Aug 10, 2026');
  });

  it("keeps the organization's own clock and date order in Spanish", () => {
    expect(groupMoment(value, 'America/New_York', 'es-ES', { country: 'ES', dateOrder: 'DMY', clock: 'h23', weekStart: 1, weekendDays: [6, 7] })).toBe('3 ago 2026, 12:31 EDT');
    expect(groupMoment('2026-08-03T22:31:00Z', 'America/New_York', 'es-ES', { country: 'ES', dateOrder: 'DMY', clock: 'h23', weekStart: 1, weekendDays: [6, 7] })).toBe('3 ago 2026, 18:31 EDT');
  });
});

describe('Worker record copy', () => {
  it('preserves the issue of time labels and meeting response acronyms', () => {
    const source = readFileSync(new URL('../features/LiveLivedInScreens.tsx', import.meta.url), 'utf8');
    // Record 12808 (ios-member-300, ios-advisor-307): a record's date is the grey meta line, as written.
    expect(source).toContain('<Body muted>{chapterDate(item.occurredAt, viewerZone, locale, t, regionalFormats)}</Body>');
    // Record 12808: the event pill also names its tone; the supplied case is kept.
    expect(source).toContain("<MetaRow label={t('EVENT')} status={status} preserveStatusCase tone={");
    expect(source).toContain("pillSuppliedCase: { textTransform: 'none' }");
  });

  it('uses localized singular and plural wording for survey and reward counts', () => {
    const text = nativeUiText('es');
    expect(text('1 required question still needs an answer.')).toBe('Aún falta responder 1 pregunta obligatoria.');
    expect(text('{count} required questions still need an answer.', { count: 2 })).toBe('Aún faltan 2 preguntas obligatorias por responder.');
    expect(text('{count} action', { count: 1 })).toBe('1 acción');
    expect(text('{count} actions', { count: 2 })).toBe('2 acciones');
    expect(text('No RSVP')).toBe('Sin confirmación de asistencia');
  });
});

// BUG-UG-NATIVE-WORKLOAD-HISTORY-SHOWS-EACH-LOG-ONE-DAY-EARLY-20261118 (#9163).
describe('deviceDayRange', () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  // The phone's own words for a calendar day, built from local fields so the
  // expectation never passes through UTC.
  const localDay = (year: number, month: number, date: number) => new Date(year, month - 1, date, 12)
    .toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

  it('formats a day and range in the selected language without moving either endpoint', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    expect(deviceCalendarDay('2026-11-02', 'en-US')).toBe('Nov 2, 2026');
    expect(deviceCalendarDay('2026-11-02', 'es-US')).toBe('2 nov 2026');
    expect(deviceCalendarDay('2026-02-30', 'es-US')).toBeNull();
    expect(deviceDayRange(['2026-11-02', '2026-11-10'], 'es-US')).toBe('2 nov 2026 – 10 nov 2026');
  });

  it('shows a workload log saved for Nov 18 as Nov 18 on a phone in Eastern time', () => {
    vi.stubEnv('TZ', 'America/New_York');
    const range = deviceDayRange(['2026-11-18', '2026-11-18']);
    expect(range).toBe(`${localDay(2026, 11, 18)} – ${localDay(2026, 11, 18)}`);
    expect(range).not.toContain('17');
  });

  it('keeps the logged day in every zone, behind or ahead of UTC', () => {
    for (const zone of ['America/New_York', 'America/Los_Angeles', 'Pacific/Honolulu', 'UTC', 'Asia/Tokyo', 'Pacific/Kiritimati']) {
      vi.stubEnv('TZ', zone);
      expect(deviceDayRange(['2026-11-18', '2026-03-08', '2026-11-01'])).toBe(`${localDay(2026, 3, 8)} – ${localDay(2026, 11, 18)}`);
    }
  });

  it('keeps a timestamp at its own instant and skips a day that does not exist', () => {
    vi.stubEnv('TZ', 'America/New_York');
    expect(deviceDayRange(['2026-11-18T03:30:00Z', '2026-11-18 15:00:00.123456+00'])).toBe(`${localDay(2026, 11, 17)} – ${localDay(2026, 11, 18)}`);
    expect(deviceDayRange(['2026-02-30', 'yesterday', ''])).toBe('');
    expect(deviceDayRange([])).toBe('');
  });

  it('skips a missing (null or undefined) endpoint instead of throwing', () => {
    vi.stubEnv('TZ', 'America/New_York');
    const start = `${localDay(2026, 11, 18)} – ${localDay(2026, 11, 18)}`;
    expect(deviceDayRange([null])).toBe('');
    expect(deviceDayRange([undefined])).toBe('');
    expect(deviceDayRange(['2026-11-18', null])).toBe(start);
    expect(deviceDayRange(['2026-11-18', undefined])).toBe(start);
  });

  it('heads the Workplace log history, the Reports cards and the Meetings summary', () => {
    const source = readFileSync(new URL('../features/LiveLivedInScreens.tsx', import.meta.url), 'utf8');
    // #12813: the history range sits under its History heading, with the log count beside it.
    expect(source).toContain('<MetaRow label={deviceDayRange(data.logs.map((item) => item.loggedOn), locale)} status={workloadLogCount(data.logs.length, t)} preserveStatusCase />');
    expect(source).toContain('<Body muted>{deviceDayRange(workload.logs.map((item) => item.loggedOn), locale)}</Body>');
    // #9446: the Events summary is on the reader's group clock.
    expect(source).toContain('groupZoneDayRange(events?.map((item) => item.eventDate || item.startsAt) ?? [], locale, viewerZone)');
    expect(source).not.toMatch(/function dateRange\(/);
  });
});

// #6934, #9446 since: every listed surface reads the group clock, so no screen
// mixes zones, null-safe.
describe('native date displays', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const momentSurfaces = [
    '../features/FeatureScreen.tsx',
    '../components/ChapterLeadershipCard.tsx',
  ];
  // #9530: conversation and reply times moved from the phone clock to the
  // reader's delivered group clock, with the zone named.
  const groupClockSurfaces = [
    '../components/MessageReplies.tsx',
    '../../app/task-conversation/[id].tsx',
    '../../app/peer-conversation/[id].tsx',
  ];

  it.each(groupClockSurfaces)('%s reads the group clock and never prints an unreadable value', (path) => {
    const source = read(path);
    expect(source).toContain('useSessionViewerTimeZone()');
    expect(source).toMatch(/formatZoneInstant\(parseDatabaseTimestamp\([^)]*\), language, viewerZone, regionalFormats\) \?\? t\('[Tt]ime unavailable'\)/);
    expect(source).not.toMatch(/groupMoment|zoneDateTime/);
  });

  it.each(momentSurfaces)('%s reads the group clock through the shared stamp and never prints an unreadable value', (path) => {
    const source = read(path);
    expect(source).toContain('useSessionViewerTimeZone()');
    expect(source).toMatch(/groupMoment\(/);
    expect(source).not.toMatch(/zoneDateTime/);
    expect(source).not.toMatch(/new Date\([^)]*\)\.toLocaleString\(/);
  });

  // #9530: event discussion times moved to the reader's delivered group clock.
  it('reads meeting discussion times on the group clock', () => {
    const source = read('../components/EventDiscussionReader.tsx');
    expect(source).toContain('useSessionViewerTimeZone()');
    expect(source).toContain('formatZoneInstant(parseDatabaseTimestamp(message.createdAt), language, viewerZone, regionalFormats) ?? copy.timeUnavailable');
    expect(source).not.toMatch(/groupMoment|zoneDateTime/);
  });

  it('reads campaign records, Updated lines and one-on-ones on the group clock, and their own formatters on briefings, rewards, and one-on-ones', () => {
    const source = read('../features/LiveLivedInScreens.tsx');
    expect(source).toContain("const scheduleLabel = appointmentRangeLabel(appointment.startsAt, appointment.endsAt, zone, locale, regionalFormats) ?? t('Time unavailable');");
    expect(source).toContain("return zoneDateTime(value, timeZone, locale, formats) ?? t('Time unavailable');");
    expect(source).toContain('<Body muted>{chapterDate(item.occurredAt, viewerZone, locale, t, regionalFormats)}</Body>');
    expect(source).toContain('{briefingTime(broadcast.publishedAt)}');
    expect(source).toContain('{evidenceUpdatedMeta(document.updatedAt, viewerZone, language)}');
    expect(source).toContain('{wrapMeta(scheduleLabel)}{appointment.place ?');
    expect(source).not.toContain('Updated {formatDate(');
  });
});

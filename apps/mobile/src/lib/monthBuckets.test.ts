import { afterEach, describe, expect, it, vi } from 'vitest';

import { groupMoment } from './evidenceTimestamp';
import { monthBarShare, monthBuckets, monthLabelSizes, monthSeries } from './monthBuckets';
import { pulseScaleTop } from './pulseCatalog';

afterEach(() => { vi.unstubAllEnvs(); });

// BUG-UG-NATIVE-REWARDS-MONTH-GROUPS-COUNT-AN-EASTERN-EVENING-IN-THE-NEXT-MONTH-20261118
// (#9170): each entry counts in the month its own ledger row shows.
type Reward = { occurredAt: string; points: number };
const rewardMonths = (events: Reward[], locale?: 'en-US' | 'es-US') => monthBuckets(events, (event) => event.occurredAt, (event) => event.points, locale);

// 10:30 PM ET on Sat Oct 31, 2026, the record's example: already November in UTC.
const EASTERN_EVENING = '2026-11-01T02:30:00Z';
// 1:30 AM ET on Sun Nov 1, 2026: early the next morning.
const EASTERN_EARLY = '2026-11-01T05:30:00Z';
// 1:00 AM in Tokyo on Sun Nov 1, 2026: still October in UTC.
const TOKYO_EARLY = '2026-10-31T16:00:00Z';

const labels = {
  'en-US': { '2026-10': 'October 2026', '2026-11': 'November 2026' },
  'es-US': { '2026-10': 'octubre de 2026', '2026-11': 'noviembre de 2026' },
} as const;
// The month each instant falls in on a phone set to each zone.
const expected: Record<string, Record<string, '2026-10' | '2026-11'>> = {
  'America/New_York': { [EASTERN_EVENING]: '2026-10', [EASTERN_EARLY]: '2026-11', [TOKYO_EARLY]: '2026-10' },
  'America/Los_Angeles': { [EASTERN_EVENING]: '2026-10', [EASTERN_EARLY]: '2026-10', [TOKYO_EARLY]: '2026-10' },
  'Pacific/Honolulu': { [EASTERN_EVENING]: '2026-10', [EASTERN_EARLY]: '2026-10', [TOKYO_EARLY]: '2026-10' },
  'Asia/Tokyo': { [EASTERN_EVENING]: '2026-11', [EASTERN_EARLY]: '2026-11', [TOKYO_EARLY]: '2026-11' },
};
const locales: Array<'en-US' | 'es-US'> = ['en-US', 'es-US'];
const cases = Object.keys(expected).flatMap((zone) => locales.map((locale) => [zone, locale] as [string, 'en-US' | 'es-US']));

describe('Contributions month groups', () => {
  it.each(cases)('count each action in the month its ledger row shows, on a phone set to %s (%s)', (zone, locale) => {
    vi.stubEnv('TZ', zone);
    for (const occurredAt of [EASTERN_EVENING, EASTERN_EARLY, TOKYO_EARLY]) {
      const month = expected[zone]![occurredAt]!;
      // The ledger row and month bucket both use the phone's existing clock.
      const displayMonth = labels['en-US'][month].slice(0, 3);
      const stamp = groupMoment(occurredAt, zone, 'en-US');
      expect(stamp?.startsWith(`${displayMonth} `)).toBe(true);
      expect(rewardMonths([{ occurredAt, points: 10 }], locale)).toEqual([{ key: month, label: labels[locale][month], count: 1, total: 10 }]);
    }
  });

  it('splits an Eastern month-end evening and the next morning into October and November on an Eastern phone', () => {
    vi.stubEnv('TZ', 'America/New_York');
    const months = rewardMonths([{ occurredAt: EASTERN_EVENING, points: 10 }, { occurredAt: EASTERN_EARLY, points: 5 }], 'en-US');
    expect(months).toEqual([
      { key: '2026-11', label: 'November 2026', count: 1, total: 5 },
      { key: '2026-10', label: 'October 2026', count: 1, total: 10 },
    ]);
  });

  it('keeps an unreadable time in its own group', () => {
    expect(rewardMonths([{ occurredAt: 'not a time', points: 3 }])).toEqual([{ key: 'unknown', label: 'Unknown date', count: 1, total: 3 }]);
  });
});

describe('Workload month groups', () => {
  it.each(['America/New_York', 'America/Los_Angeles', 'Pacific/Honolulu', 'Asia/Tokyo', 'Pacific/Kiritimati'])('keep a log on the month of its date on a phone set to %s', (zone) => {
    vi.stubEnv('TZ', zone);
    const logs = [{ loggedOn: '2026-10-31', items: 2 }, { loggedOn: '2026-11-01', items: 3 }];
    expect(monthBuckets(logs, (log) => log.loggedOn, (log) => log.items, 'en-US')).toEqual([
      { key: '2026-11', label: 'November 2026', count: 1, total: 3 },
      { key: '2026-10', label: 'October 2026', count: 1, total: 2 },
    ]);
  });
});

// #12813: the Rewards chart's twelve months, a quiet month a zero.
describe('monthSeries', () => {
  const bucket = (key: string, total: number) => ({ key, label: key, count: 1, total });
  const september = new Date(2026, 8, 15);

  it('runs twelve months up to the current month, oldest first, with quiet months as zero', () => {
    const series = monthSeries([bucket('2026-07', 20), bucket('2026-05', 5), bucket('unknown', 99)], 12, 'en-US', september);
    expect(series).toHaveLength(12);
    expect(series[0]).toMatchObject({ key: '2025-10', label: 'Oct', year: '2025', spoken: 'October 2025', total: 0 });
    // Ledger 1478: the two quiet months since the newest entry are drawn as zero.
    expect(series.slice(-3)).toMatchObject([
      { key: '2026-07', total: 20 }, { key: '2026-08', total: 0 }, { key: '2026-09', label: 'Sep', year: null, spoken: 'September 2026', total: 0 },
    ]);
    expect(series.find((point) => point.key === '2026-05')?.total).toBe(5);
    // The year is drawn under the first column and under January only.
    expect(series.filter((point) => point.year).map((point) => `${point.label} ${point.year}`)).toEqual(['Oct 2025', 'Jan 2026']);
  });

  it('ends at a later entry month, crosses a year end, and is empty with no dated month', () => {
    expect(monthSeries([bucket('2027-01', 3)], 3, 'en-US', september).map((point) => point.key)).toEqual(['2026-11', '2026-12', '2027-01']);
    expect(monthSeries([bucket('2026-12', 3)], 3, 'es', new Date(2027, 1, 1)).map((point) => point.spoken)).toEqual(['diciembre de 2026', 'enero de 2027', 'febrero de 2027']);
    expect(monthSeries([bucket('unknown', 4)], 12, 'en-US', september)).toEqual([]);
  });
});

// Ledger 1478: a column's height against the chart's own scale.
describe('monthBarShare', () => {
  it('draws each month against the pulse scale top, a negative month as no bar', () => {
    const totals = [0, 12, 40, -5];
    const top = pulseScaleTop(totals.map((total) => Math.max(0, total)));
    expect(top).toBeGreaterThan(40);
    expect(totals.map((total) => monthBarShare(total, top))).toEqual([0, 12 / top, 40 / top, 0]);
    expect(monthBarShare(90, 50)).toBe(1);
    expect(monthBarShare(10, 0)).toBe(0);
  });
});

// The iPhone Duo's cover gives a month 21 points, and cut "2026" to "20…".
describe('monthLabelSizes', () => {
  it('keeps the months at their size there and shrinks the year to its column', () => {
    const { month, year } = monthLabelSizes(21.4, 10, 1);
    expect(month).toBe(10);
    expect(year).toBeLessThan(9);
    expect(year * 2.4).toBeLessThanOrEqual(21.4);
  });

  it('grows with the text size only as far as a column holds', () => {
    expect(monthLabelSizes(33, 10, 1.353)).toEqual({ month: 13.53, year: 13.2 });
    expect(monthLabelSizes(21.4, 10, 3.571).month).toBeLessThan(10.5);
  });

  it('draws the plain size until the columns are measured', () => {
    expect(monthLabelSizes(-2.75, 10, 3.571)).toEqual({ month: 10, year: 10 });
  });
});

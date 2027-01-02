import { deviceDay } from './evidenceTimestamp';
import { compareCodeUnits } from './compareText';

// BUG-UG-NATIVE-REWARDS-MONTH-GROUPS-COUNT-AN-EASTERN-EVENING-IN-THE-NEXT-MONTH-20261118
//: the Rewards and Workload month cards keyed each entry by its UTC
// month, so an action on the last evening of a month (10:30 PM ET on Oct 31)
// counted in the next month while its own ledger row, printed in the phone's
// zone, showed Oct 31. An entry now counts in the month its row shows: a
// timestamp (a reward's occurred_at) in the phone's own zone, and a date with
// no time (a workload log's logged_on) on its own calendar day, as deviceDay
// reads both .

export type MonthBucket = { key: string; label: string; count: number; total: number };

/** The month an entry counts in (YYYY-MM in the phone's zone), or 'unknown'. */
export function monthKey(value: string): string {
  const date = deviceDay(value);
  return date ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}` : 'unknown';
}

export function monthBuckets<T>(items: readonly T[], dateOf: (item: T) => string, valueOf: (item: T) => number, locale?: string): MonthBucket[] {
  const result = new Map<string, MonthBucket>();
  for (const item of items) {
    const date = deviceDay(dateOf(item));
    const key = monthKey(dateOf(item));
    const current = result.get(key) ?? { key, label: date ? date.toLocaleDateString(locale, { month: 'long', year: 'numeric' }) : 'Unknown date', count: 0, total: 0 };
    current.count += 1; current.total += valueOf(item); result.set(key, current);
  }
  return [...result.values()].sort((left, right) => compareCodeUnits(right.key, left.key));
}

export type MonthPoint = {
  key: string;
  /** The short month name drawn under the column. */
  label: string;
  /** The year drawn under the first column and under each January, else null. */
  year: string | null;
  /** The month and year a screen reader hears. */
  spoken: string;
  total: number;
};

function keyOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

// #12813: the Rewards chart shows twelve months,
// oldest first, a quiet month as a zero, so a gap shows as a gap
// (android-steward-283) instead of vanishing. Ledger 1478: the window ends at
// the current month (or a later entry's month), so recent quiet months show as
// zero too, and the year is drawn under the first column and each January and
// read with every month, so a window that crosses a year says which.
export function monthSeries(buckets: readonly MonthBucket[], count = 12, locale?: string, now: Date = new Date()): MonthPoint[] {
  const known = buckets.filter((bucket) => bucket.key !== 'unknown');
  const newest = known.map((bucket) => bucket.key).sort(compareCodeUnits).at(-1);
  if (!newest) return [];
  const current = keyOf(now);
  const end = compareCodeUnits(newest, current) > 0 ? newest : current;
  const totals = new Map(known.map((bucket) => [bucket.key, bucket.total]));
  const [year, month] = end.split('-').map(Number) as [number, number];
  const points: MonthPoint[] = [];
  for (let back = count - 1; back >= 0; back -= 1) {
    const date = new Date(year, month - 1 - back, 1);
    const key = keyOf(date);
    points.push({
      key,
      label: date.toLocaleDateString(locale, { month: 'short' }),
      year: back === count - 1 || date.getMonth() === 0 ? String(date.getFullYear()) : null,
      spoken: date.toLocaleDateString(locale, { month: 'long', year: 'numeric' }),
      total: totals.get(key) ?? 0,
    });
  }
  return points;
}

// The widest text drawn under a column, in ems of Public Sans: "May" and
// "sept" run just under 2, the four digits of a year about 2.4.
const MONTH_LABEL_EM = 2.1;
const YEAR_LABEL_EM = 2.5;

/** The one size every month under the chart takes, and the years' size: the
 * text size asked for, or the largest that still fits a column. The iPhone
 * Duo's cover gives a month about 21 points, which cut "2026" to "20…". */
export function monthLabelSizes(columnWidth: number, baseSize: number, fontScale: number): { month: number; year: number } {
  if (!(columnWidth > 0)) return { month: baseSize, year: baseSize };
  const asked = baseSize * fontScale;
  return { month: Math.min(asked, columnWidth / MONTH_LABEL_EM), year: Math.min(asked, columnWidth / YEAR_LABEL_EM) };
}

/** A month's column height as a share of the scale's top: a month that nets
 * negative draws no bar (ledger 1478), and nothing overflows the plot. */
export function monthBarShare(total: number, top: number): number {
  return top > 0 ? Math.min(1, Math.max(0, total) / top) : 0;
}

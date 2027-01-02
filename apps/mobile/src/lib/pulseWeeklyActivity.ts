import type { NativeLanguage } from './nativeUiCopy';
import { mobileRegionalFormatter, mobileRegionalLocale, type OrganizationRegionalFormats } from './organizationRegionalFormats';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HOURS = 24;
const DAYS = 7;
const MS_PER_DAY = 86_400_000;

export type PulseActivityDay = { date: string; hours: readonly number[] };
export type PulseActivityWeek = {
  days: readonly PulseActivityDay[];
  total: number;
  peak: number;
  busiestHours: readonly number[];
  /** #13551, 3c: the server counted each person once an hour. Such hours are never added up into a week. */
  people: boolean;
};
type ActivityRelease = { start: Date; people: boolean } & (
  | { granularity: 'hour'; week: PulseActivityWeek }
  | { granularity: 'day'; days: { day: Date; count: number }[] }
  | { granularity: 'week'; total: number }
);

/** The week's total and its busiest hours in words: under the drawing, and what a screen reader says for the card. */
export function pulseActivityWords(week: PulseActivityWeek, language: NativeLanguage, formats?: OrganizationRegionalFormats | null): { total: string; busiest: string } {
  const spanish = language === 'es', locale = mobileRegionalLocale(language, formats);
  // These hours label buckets, so formatting them must not shift them.
  const hour = mobileRegionalFormatter(locale, { hour: 'numeric', timeZone: 'UTC', hour12: true }, formats); // zone-labelled: the chart names these buckets as chapter clock hours.
  const hours = week.busiestHours.map((n) => hour.format(new Date(Date.UTC(2000, 0, 1, n)))).join(', ');
  if (week.people) return {
    total: spanish ? 'Personas activas en cada hora del reloj de la campaña' : 'People active in each hour of the campaign clock',
    busiest: hours ? (spanish ? 'Horas de más actividad: ' : 'Busiest hours: ') + hours : spanish ? 'Nadie estuvo activo.' : 'No one was active.',
  };
  const total = new Intl.NumberFormat(locale).format(week.total);
  return {
    total: spanish ? `${total} interacciones esta semana` : `${total} interactions this week`,
    busiest: hours ? (spanish ? 'Horas de más actividad: ' : 'Busiest hours: ') + hours : spanish ? 'Sin interacciones.' : 'No interactions.',
  };
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function calendarDay(date: unknown): Date | null {
  if (typeof date !== 'string' || !DAY.test(date)) return null;
  // The server supplies chapter calendar dates, not instants. Anchor only
  // for calendar arithmetic; the phone never chooses the reporting zone.
  const midnight = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(midnight.getTime()) && midnight.toISOString().slice(0, 10) === date ? midnight : null; // utc-day: validate the server's calendar date copied into the UTC anchor above.
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** What an answer counts. Absent is events, as every answer was before #13551; anything unknown is refused, never named wrongly. */
function countsPeople(result: Record<string, unknown>): boolean | null {
  return result.counts === undefined ? false : result.counts === 'people' ? true : null;
}

/** The chart consumes a whole released week. A hidden hour must not become zero. */
export function parsePulseActivityWeek(data: unknown, chapterID: string): PulseActivityWeek | null {
  const result = record(data);
  if (result.state !== 'ready' || result.chapterId !== chapterID || !Array.isArray(result.days) || result.days.length !== DAYS) return null;
  const first = calendarDay(result.weekStart), people = countsPeople(result);
  if (people === null || !first || first.getUTCDay() !== 1) return null;
  const days: PulseActivityDay[] = [];
  const hourTotals = Array<number>(HOURS).fill(0);
  let total = 0, peak = 0;
  const rawDays: readonly unknown[] = result.days;
  for (const [index, value] of rawDays.entries()) {
    const day = record(value), date = calendarDay(day.date);
    if (!date || date.getTime() !== first.getTime() + index * MS_PER_DAY || typeof day.date !== 'string'
      || !Array.isArray(day.hours) || day.hours.length !== HOURS) return null;
    const hours: number[] = [];
    const rawHours: readonly unknown[] = day.hours;
    for (const [hour, count] of rawHours.entries()) {
      if (!isCount(count)) return null;
      hours.push(count);
      total += count;
      peak = Math.max(peak, count);
      hourTotals[hour] = hourTotals[hour]! + count;
    }
    days.push({ date: day.date, hours });
  }
  if (!Number.isSafeInteger(total)) return null;
  const busiest = Math.max(...hourTotals);
  const busiestHours = busiest ? hourTotals.flatMap((count, hour) => count === busiest ? [hour] : []) : [];
  return { days, total, peak, busiestHours, people };
}

export function parsePulseActivityRelease(data: unknown, chapterID: string): ActivityRelease | null {
  const result = record(data);
  const start = calendarDay(result.weekStart), people = countsPeople(result);
  if (people === null || result.state !== 'ready' || result.chapterId !== chapterID || !start || start.getUTCDay() !== 1) return null;
  if (result.granularity === 'hour') {
    const week = parsePulseActivityWeek(data, chapterID);
    return week && { start, people, granularity: 'hour', week };
  }
  if (result.granularity === 'week') {
    return isCount(result.total) ? { start, people, granularity: 'week', total: result.total } : null;
  }
  if (result.granularity !== 'day' || !Array.isArray(result.days) || result.days.length !== DAYS) return null;
  const days = [];
  const rawDays: readonly unknown[] = result.days;
  for (const [offset, item] of rawDays.entries()) {
    const row = record(item), day = calendarDay(row.date);
    if (!day || day.getTime() !== start.getTime() + offset * MS_PER_DAY || !isCount(row.count)) return null;
    days.push({ day, count: row.count });
  }
  return { start, people, granularity: 'day', days };
}

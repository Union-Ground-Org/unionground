import { parseDatabaseTimestamp } from './evidenceTimestamp';
import { mobileRegionalFormatter, type OrganizationRegionalFormats } from './organizationRegionalFormats';

// #12829 (UX-UNIONGROUND-AUDIT-APPS-LIST-NEEDS-GROUPING-20261207): the
// appointment list has a stated order. Upcoming runs soonest first, so the
// next meeting is the first card (ios-steward-019); Past & closed runs newest
// first under one header per month, in the group's time zone the cards print
// in (ios-advisor-244, ios-admin-223, ios-vp-293).
type Timed = { startsAt: string; status: string };

const startOf = (item: Timed) => parseDatabaseTimestamp(item.startsAt)?.getTime() ?? Number.NaN;

export function appointmentListSections<T extends Timed>(items: readonly T[], now: number): { upcoming: T[]; pastOrClosed: T[] } {
  const upcoming: T[] = [];
  const pastOrClosed: T[] = [];
  for (const item of items) {
    const start = startOf(item);
    if (item.status === 'confirmed' && start >= now) upcoming.push(item);
    else pastOrClosed.push(item);
  }
  // A start that cannot be read sorts last in either list.
  const key = (item: T, missing: number) => { const start = startOf(item); return Number.isNaN(start) ? missing : start; };
  upcoming.sort((a, b) => key(a, Infinity) - key(b, Infinity));
  pastOrClosed.sort((a, b) => key(b, -Infinity) - key(a, -Infinity));
  return { upcoming, pastOrClosed };
}

export type AppointmentMonth<T> = { key: string; label: string; items: T[] };

/** Consecutive items of one month under one label, keeping the list's own order. */
export function appointmentMonths<T extends Timed>(items: readonly T[], timeZone: string, locale: string, formats?: OrganizationRegionalFormats | null): AppointmentMonth<T>[] {
  const label = mobileRegionalFormatter(locale, { timeZone, month: 'long', year: 'numeric' }, formats);
  const monthKey = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' });
  const months: AppointmentMonth<T>[] = [];
  for (const item of items) {
    const start = parseDatabaseTimestamp(item.startsAt);
    const key = start ? monthKey.format(start) : 'unknown';
    const last = months[months.length - 1];
    if (last?.key === key) { last.items.push(item); continue; }
    const text = start ? label.format(start) : '';
    months.push({ key, label: text ? text.charAt(0).toLocaleUpperCase(locale) + text.slice(1) : '', items: [item] });
  }
  return months;
}

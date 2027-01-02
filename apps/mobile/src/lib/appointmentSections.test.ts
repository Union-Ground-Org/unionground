import { describe, expect, it } from 'vitest';

import { appointmentListSections, appointmentMonths } from './appointmentSections';

// #12829 (ios-steward-019, ios-advisor-244, ios-admin-223, ios-vp-293): the
// steward's next meeting was the last Upcoming card (the list ran latest
// first), and months of past appointments ran as one undivided stack.
const row = (id: string, startsAt: string, status = 'confirmed') => ({ id, startsAt, status });
const now = Date.parse('2026-12-07T19:00:00Z'); // Mon Dec 7, 2:00 PM ET

describe('one-on-one list order', () => {
  it('runs Upcoming soonest first and Past & closed newest first', () => {
    const { upcoming, pastOrClosed } = appointmentListSections([
      row('dec-14', '2026-12-14T15:00:00Z'),
      row('dec-9-pm', '2026-12-09T20:15:00Z'),
      row('dec-9-am', '2026-12-09T14:00:00Z'),
      row('dec-7-345', '2026-12-07T20:45:00Z'),
      row('dec-7-315', '2026-12-07T20:15:00Z'),
      row('nov-25', '2026-11-25T15:00:00Z'),
      row('dec-2', '2026-12-02T15:00:00Z'),
      row('dec-10-cancelled', '2026-12-10T15:00:00Z', 'cancelled'),
      row('sep-2025', '2025-09-03T15:00:00Z'),
    ], now);
    expect(upcoming.map((item) => item.id)).toEqual(['dec-7-315', 'dec-7-345', 'dec-9-am', 'dec-9-pm', 'dec-14']);
    expect(pastOrClosed.map((item) => item.id)).toEqual(['dec-10-cancelled', 'dec-2', 'nov-25', 'sep-2025']);
  });

  it('keeps an unreadable start out of the way at the end of either list', () => {
    const { upcoming, pastOrClosed } = appointmentListSections([
      row('bad', 'not a time', 'cancelled'), row('late', '2026-12-01T15:00:00Z', 'cancelled'), row('next', '2026-12-08T15:00:00Z'),
    ], now);
    expect(upcoming.map((item) => item.id)).toEqual(['next']);
    expect(pastOrClosed.map((item) => item.id)).toEqual(['late', 'bad']);
  });

  it('does not reorder the list it was given', () => {
    const items = [row('b', '2026-12-14T15:00:00Z'), row('a', '2026-12-09T15:00:00Z')];
    appointmentListSections(items, now);
    expect(items.map((item) => item.id)).toEqual(['b', 'a']);
  });
});

describe('past one-on-ones by month', () => {
  const past = [
    row('dec-2', '2026-12-02T15:00:00Z'), row('dec-1', '2026-12-01T15:00:00Z'),
    // 11:30 PM ET on Nov 30 is Dec 1 in UTC: it belongs to November.
    row('nov-30-late', '2026-12-01T04:30:00Z'),
    row('nov-25', '2026-11-25T15:00:00Z'), row('sep-2025', '2025-09-03T15:00:00Z'),
  ];

  it.each([
    ['en-US', ['December 2026', 'November 2026', 'September 2025']],
    ['es-US', ['Diciembre de 2026', 'Noviembre de 2026', 'Septiembre de 2025']],
  ])('heads each month once, in the group time zone (%s)', (locale, labels) => {
    const months = appointmentMonths(past, 'America/New_York', locale);
    expect(months.map((month) => month.label)).toEqual(labels);
    expect(months.map((month) => month.items.map((item) => item.id))).toEqual([['dec-2', 'dec-1'], ['nov-30-late', 'nov-25'], ['sep-2025']]);
  });

  it('gives an unreadable start its own group with no header', () => {
    const months = appointmentMonths([row('bad', 'not a time', 'cancelled')], 'America/New_York', 'en-US');
    expect(months).toEqual([{ key: 'unknown', label: '', items: [row('bad', 'not a time', 'cancelled')] }]);
  });
});

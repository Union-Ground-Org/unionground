import { describe, expect, it } from 'vitest';
import { parsePulseActivityRelease, parsePulseActivityWeek } from './pulseWeeklyActivity';

const makeWeek = () => ({
  state: 'ready', chapterId: 'north', weekStart: '2026-11-30',
  days: ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']
    .map((date) => ({ date, hours: Array<number | null>(24).fill(0) })),
});

describe('Weekly activity chart input', () => {
  it('keeps calendar order across months and keeps tied busiest hours', () => {
    const week = makeWeek();
    week.days[0]!.hours[8] = 25;
    week.days[1]!.hours[9] = 50;
    week.days[6]!.hours[8] = 25;
    expect(parsePulseActivityWeek(week, 'north')).toMatchObject({ total: 100, peak: 50, busiestHours: [8, 9] });
  });
  it('distinguishes a released zero from a withheld hour and rejects the wrong campaign', () => {
    const week = makeWeek();
    expect(parsePulseActivityWeek(week, 'north')).toMatchObject({ total: 0, peak: 0, busiestHours: [] });
    expect(parsePulseActivityWeek(week, 'south')).toBeNull();
    expect(parsePulseActivityWeek({ ...week, state: 'withheld' }, 'north')).toBeNull();
    week.days[2]!.hours[16] = null;
    expect(parsePulseActivityWeek(week, 'north')).toBeNull();
  });
  it('counts people only when the answer says so, and refuses a count it does not know (#13551, 3c)', () => {
    expect(parsePulseActivityWeek(makeWeek(), 'north')?.people).toBe(false);
    expect(parsePulseActivityWeek({ ...makeWeek(), counts: 'people' }, 'north')?.people).toBe(true);
    expect(parsePulseActivityWeek({ ...makeWeek(), counts: 'visits' }, 'north')).toBeNull();
    expect(parsePulseActivityRelease({ ...makeWeek(), granularity: 'week', total: 30, counts: null }, 'north')).toBeNull();
  });
  it('rejects skipped days and incomplete hourly rows', () => {
    const reordered = makeWeek();
    [reordered.days[0], reordered.days[1]] = [reordered.days[1]!, reordered.days[0]!];
    expect(parsePulseActivityWeek(reordered, 'north')).toBeNull();
    const incomplete = makeWeek();
    incomplete.days[6]!.hours.pop();
    expect(parsePulseActivityWeek(incomplete, 'north')).toBeNull();
  });
});

import { describe, expect, it, vi } from 'vitest';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';
import { localizePulseHistoryCard, pulseHistoryCards, weekLabel } from './pulseHistory';

const point = (week: string, value: number | null, withheld = false, recorded = true) => ({ week, value, withheld, recorded });
const history = {
  locked: false, privacyFloor: 25, since: '2026-11-02', complete: false, weeks: ['2026-11-02', '2026-11-09'],
  series: [
    { level: 'chapter', measure: 'meeting_checkins', direction: 'up', points: [point('2026-11-02', 27), point('2026-11-09', 31)] },
    { level: 'chapter', measure: 'meeting_checkins', direction: null, points: [point('2026-11-02', null, true), point('2026-11-09', 40)] },
    { level: 'local', measure: 'meeting_checkins', direction: 'flat', points: [point('2026-11-02', 0), { ...point('2026-11-09', null), pending: true }] },
  ],
};
describe('Pulse weekly history', () => {
  it('draws stored weeks and the server direction, a withheld week as Hidden in its place', () => {
    const cards = pulseHistoryCards(history);
    expect(cards.map((card) => card.id)).toEqual(['history-chapter-meeting_checkins', 'history-chapter-meeting_checkins', 'history-local-meeting_checkins']);
    expect(cards[0]).toMatchObject({ rows: [{ label: 'Nov 2, 2026', value: 27 }, { label: 'Nov 9, 2026', value: 31 }], message: 'Up from the week before.', period: 'Since the week of Nov 2, 2026 · ET', category: 'meetings' });
    // Record 12818 (ios-coordinator-205), standards 2.11: never left out, never drawn as zero.
    expect(cards[1]).toMatchObject({ rows: [{ label: 'Nov 2, 2026', value: 0, hidden: true }, { label: 'Nov 9, 2026', value: 40 }], message: '1 week was withheld to protect a small group.', category: 'meetings' });
    expect(cards[0]!.rows.some((row) => 'hidden' in row)).toBe(false);
    expect(cards[2]).toMatchObject({ title: 'Meeting check-ins by week · whole organization', rows: [{ label: 'Nov 2, 2026', value: 0 }],
      message: 'Unchanged from the week before. 1 week will show once its calendar months close with every week recorded.' });
    expect(pulseHistoryCards({ ...history, complete: true })[0]?.period).toBe('Last twelve weeks · ET');
  });
  // Tooling ledger 1696: one small group withholds a whole week, so the note
  // gives the reason and never says the week had fewer than the floor.
  it('names withheld weeks with the small-group reason in English and Spanish', () => {
    const two = { ...history, series: [{ level: 'chapter', measure: 'meeting_checkins', direction: null, points: [point('2026-11-02', null, true), point('2026-11-09', null, true), point('2026-11-16', 40)] }] };
    const [english] = pulseHistoryCards(two);
    expect(english!.message).toBe('2 weeks were withheld to protect a small group.');
    expect(localizePulseHistoryCard(english!, 'es').message).toBe('Se ocultaron 2 semanas para proteger a un grupo pequeño.');
    expect(localizePulseHistoryCard(pulseHistoryCards(history)[1]!, 'es').message).toBe('Se ocultó 1 semana para proteger a un grupo pequeño.');
    for (const card of [english!, localizePulseHistoryCard(english!, 'es')]) expect(card.message).not.toMatch(/fewer than|menos de|25/);
  });
  it('draws a run of weeks as the Pulse columns, with at most six dates under them', () => {
    const weeks = Array.from({ length: 12 }, (_, index) => new Date(Date.UTC(2026, 8, 14 + index * 7)).toISOString().slice(0, 10));
    const [card] = pulseHistoryCards({ ...history, complete: true, series: [{ level: 'chapter', measure: 'meeting_checkins', direction: 'up', points: weeks.map((week, index) => point(week, index === 3 ? null : 10 + index, index === 3)) }] });
    // Record 12818 (android-advisor-164, android-admin-162): twelve columns, not twelve stacked bars.
    expect(card!.rows).toHaveLength(12);
    expect(card!.trend).toMatchObject({ series: 'check-ins', latest: 'latest week shown' });
    expect(card!.trend!.marks).toHaveLength(12);
    expect(card!.trend!.marks[11]).toEqual({ axis: '11/30', name: 'Week of Nov 30, 2026', spoken: 'Week of Nov 30, 2026' });
    expect(card!.trend!.marks.filter((mark) => mark.axis)).toHaveLength(6);
    expect(card!.period).toBe('Last twelve weeks · ET');
    const [spanish] = pulseHistoryCards({ ...history, series: [{ level: 'chapter', measure: 'meeting_checkins', direction: null, points: [point('2026-11-02', 3), point('2026-11-09', 4)] }] }).map((item) => localizePulseHistoryCard(item, 'es'));
    expect(spanish!.trend).toMatchObject({ series: 'asistencias', latest: 'semana más reciente mostrada' });
    expect(spanish!.trend!.marks[1]!.axis).toBe('9/11');
    // One week is a figure, not a run.
    expect(pulseHistoryCards({ ...history, series: [{ level: 'chapter', measure: 'meeting_checkins', direction: null, points: [point('2026-11-02', 3)] }] })[0]!.trend).toBeUndefined();
  });
  it('never invents a trend or a zero', () => {
    const [card] = pulseHistoryCards({ ...history, series: [{ level: 'chapter', measure: 'meeting_checkins', direction: 'sideways', points: [point('2026-11-02', 30, false, false), point('bad', 5)] }] });
    expect(card).toMatchObject({ rows: [], message: undefined });
    expect(pulseHistoryCards({ ...history, since: null, weeks: [], series: [{ level: 'chapter', measure: 'meeting_checkins', direction: null, points: [] }] })[0])
      .toMatchObject({ period: 'Weekly history starts after the first recorded week', message: 'No week has been recorded yet.' });
    expect(pulseHistoryCards({ ...history, series: [{ level: 'unit', measure: 'meeting_checkins', points: [] }, { level: 'chapter', measure: 'action_signups', points: [] }] })).toEqual([]);
  });
  it('shows nothing when locked and refuses malformed answers', () => {
    expect(pulseHistoryCards({ locked: true, series: history.series })).toEqual([]);
    for (const value of [null, {}, { ...history, privacyFloor: 3 }, { ...history, series: null }, { ...history, locked: undefined }]) expect(() => pulseHistoryCards(value)).toThrow();
    expect(weekLabel('2026-12-28')).toBe('Dec 28, 2026');
  });
});

// Record 15653: on an iPhone es-US wrote "nov 9, 2026".
it('names a week day first in Spanish on an iPhone', () => {
  writeSpanishDatesAsAnIphone();
  try {
    expect(weekLabel('2026-11-09', 'es-US')).toBe('9 nov 2026');
    expect(weekLabel('2026-11-09', 'en-US')).toBe('Nov 9, 2026');
    // Under the columns it wrote "11/9".
    const [english] = pulseHistoryCards({ ...history, series: [{ level: 'chapter', measure: 'meeting_checkins', direction: null, points: [point('2026-11-02', 3), point('2026-11-09', 4)] }] });
    expect(english!.trend!.marks[1]!.axis).toBe('11/9');
    expect(localizePulseHistoryCard(english!, 'es').trend!.marks[1]!.axis).toBe('9/11');
  } finally {
    vi.restoreAllMocks();
  }
});

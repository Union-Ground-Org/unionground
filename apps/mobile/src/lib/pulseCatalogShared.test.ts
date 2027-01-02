import type { OrganizationRegionalFormats } from './organizationRegionalFormats';
import { describe, expect, it } from 'vitest';
import { nextStewardDeadline, normalizePulsePeople, pulseBarAxisLabels, pulseCount, pulseDate, pulseDeadlineLabel, pulseGoalMeasure, pulseGoals, pulseObject, pulseScaleTop, pulseShape, pulseRows, pulseText, pulseTier, pulseUpdated, savedPulseChartsDrawn, sharedPulsePeriod, type PulseRow } from './pulseCatalog';
import { pulsePalette } from '../theme/pulsePalette';
import { nativeCatalogLabel } from './nativeUiCopy';
import { contrast } from '../theme/chartPalette';
import { resolveTheme } from '../theme/tokens';

const yearFirst: OrganizationRegionalFormats = {
  country: 'US', dateOrder: 'YMD', clock: 'h12', weekStart: 1, weekendDays: [6, 7],
};

it('honors explicit date order for Pulse deadlines without shifting or labeling a calendar day', () => {
  expect(pulseDeadlineLabel('2027-01-06', 'en', 'America/Los_Angeles', yearFirst)).toBe('2027 Jan 6');
  expect(pulseDeadlineLabel('2027-01-06', 'es', 'Pacific/Auckland', yearFirst)).toBe('2027 ene 6');
  expect(pulseDeadlineLabel('2027-02-29', 'en', 'America/Los_Angeles', yearFirst)).toBe('Deadline unavailable');
});

describe('shared Pulse catalogue values', () => {
  it('rejects malformed values without invented counts', () => {
    for (const value of [null, '', -1, NaN, Infinity, 'bad', {}, 1.5]) expect(pulseCount(value)).toBeNull();
    expect(pulseCount('0')).toBe(0); expect(pulseCount(4)).toBe(4);
    expect(pulseObject(null)).toEqual({}); expect(pulseObject([])).toEqual({});
    expect(pulseRows(null)).toEqual([]); expect(pulseRows([null, { id: 'a' }])).toEqual([{}, { id: 'a' }]);
    expect(pulseText(null)).toBe(''); expect(pulseText('record')).toBe('record');
    expect(pulseDate('bad')).toBeNull(); expect(pulseDate('2026-11-01')).toBe('2026-11-01');
  });
  it('keeps the shared People shape private even on malformed or aggregate payloads', () => {
    const payload = { level: 'steward', floor: 10, members: [{ id: 'a', name: 'Fictional A', score: 88, scoreHidden: true, lastActivity: '2026-11-01' }, { id: 'b', name: 'Fictional B', score: 63, scoreHidden: false, lastActivity: '2026-11-01' }], groups: [] };
    expect(normalizePulsePeople(payload, 'steward').members).toMatchObject([{ score: null, lastActivity: null }, { score: 63 }]);
    expect(() => normalizePulsePeople(null, 'steward')).toThrow();
    expect(() => normalizePulsePeople(payload, 'chapter')).toThrow();
    const chapter = normalizePulsePeople({ ...payload, level: 'chapter', groups: [{ id: 'x', name: 'Fictional campaign', count: 9, score: 80, withheld: false }] }, 'chapter');
    expect(chapter.members).toEqual([]); expect(chapter.groups[0]).toMatchObject({ count: null, score: null, withheld: true });
    expect(normalizePulsePeople({ ...payload, members: [{ id: 'a', name: 'Fictional A', score: 101, scoreHidden: false, lastActivity: 'bad' }] }, 'steward').members[0]).toMatchObject({ score: null, lastActivity: null });
    expect(normalizePulsePeople({ ...payload, level: 'local', floor: null, groups: [{ id: 'x', name: 'Fictional campaign', count: 12, score: 75, withheld: false }] }, 'local').groups[0]).toMatchObject({ count: 12, score: 75, withheld: false });
  });
  it('labels health boundaries and time zones consistently', () => {
    for (const value of [null, NaN, -1, 101]) expect(pulseTier(value).index).toBe(-1);
    for (const [score, index] of [[0, 0], [24, 0], [25, 1], [44, 1], [45, 2], [64, 2], [65, 3], [84, 3], [85, 4], [100, 4]] as const) expect(pulseTier(score).index).toBe(index);
    expect(pulseDeadlineLabel('2027-01-06T02:00:00+00:00')).toBe('Jan 5, 2027, 9:00 PM EST');
    expect(pulseDeadlineLabel('2027-01-06')).toBe('Jan 6, 2027'); expect(pulseDeadlineLabel('bad')).toContain('unavailable');
    expect(pulseUpdated(new Date('2026-11-01T18:40:00-05:00'))).toBe('Updated Nov 1, 2026, 6:40 PM EST');
    expect(pulseUpdated(new Date('bad'))).toContain('unavailable');
  });
  it('ranks the earliest unresolved deadline without depending on the phone zone', () => {
    const cases = [{ id: 'b', reference: 'B', title: 'Fictional B', deadline: '2026-11-04', status: 'active' }, { id: 'a', reference: 'A', title: 'Fictional A', deadline: '2026-11-02', status: 'active' }];
    const now = Date.parse('2026-11-01T12:00:00-05:00');
    expect(nextStewardDeadline(cases, [], now)?.item.id).toBe('a');
    expect(nextStewardDeadline(cases, [{ caseID: 'b', label: 'Response', dueAt: '2026-10-31T12:00:00-04:00' }], now)?.item.id).toBe('b');
    expect(nextStewardDeadline([{ ...cases[0]!, status: 'resolved' }], [], now)).toBeNull();
    for (const deadline of [null, 'bad', '2027-02-01']) expect(nextStewardDeadline([{ ...cases[0]!, deadline }], [], now)).toBeNull();
    expect(nextStewardDeadline([{ ...cases[0]!, deadline: '2026-07-04' }], [], Date.parse('2026-07-01T12:00:00-04:00'))?.item.id).toBe('b');
  });
  it('names every Staff access bar whole, and refuses names that cannot fit (#9341)', () => {
    const staffAccess: PulseRow[] = [
      { label: 'Staff accounts', value: 66 },
      { label: 'Two-step enrolled', value: 33 },
      { label: 'Two-step enrollment needed', value: 33 },
    ];
    const labels = pulseBarAxisLabels(staffAccess);
    expect(labels).not.toBeNull();
    expect(labels).toHaveLength(staffAccess.length);
    labels!.forEach((lines, index) => {
      // The wrapped lines rebuild the category name: no word is split or lost.
      expect(lines.join(' ')).toBe(staffAccess[index]!.label);
      expect(lines.length).toBeLessThanOrEqual(2);
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(17);
    });
    // The Spanish Staff access names fit the same slots whole (R-K10), so
    // choosing Spanish does not silently drop every axis name.
    const spanish = pulseBarAxisLabels([
      { label: 'Cuentas del personal', value: 66 },
      { label: 'Con verificación en dos pasos', value: 33 },
      { label: 'Sin verificación en dos pasos', value: 33 },
    ]);
    expect(spanish!.map((lines) => lines.join(' '))).toEqual(['Cuentas del personal', 'Con verificación en dos pasos', 'Sin verificación en dos pasos']);
    expect(pulseBarAxisLabels([
      { label: 'Campaign workers', value: 120 },
      { label: 'Joined this year', value: 30 },
    ])!.map((lines) => lines.join(' '))).toEqual(['Campaign workers', 'Joined this year']);
    expect(pulseBarAxisLabels([{ label: 'Recorded meetings', value: 4 }])!.map((lines) => lines.join(' ')))
      .toEqual(['Recorded meetings']);
    const dense = Array.from({ length: 8 }, (_, index) => ({ label: `Category number ${index} with a long name`, value: index + 1 }));
    expect(pulseBarAxisLabels(dense)).toBeNull();
    expect(pulseBarAxisLabels([
      { label: 'Antidisestablishmentarianism', value: 1 },
      { label: 'Short', value: 2 },
      { label: 'Also short', value: 3 },
    ])).toBeNull();
    expect(pulseBarAxisLabels([])).toBeNull();
  });
  it.each(['union-ground', 'union-ground-dark'] as const)('holds the worker surfaces, choices and chart marks to contrast floors in %s', (key) => {
    const theme = resolveTheme('union-ground', key === 'union-ground-dark'), colors = pulsePalette(theme);
    for (const surface of [theme.card, theme.background, theme.secondary]) {
      expect(contrast(theme.foreground, surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.mutedForeground, surface)).toBeGreaterThanOrEqual(4.5);
    }
    for (const surface of [theme.card, theme.background]) for (const mark of colors.series) expect(contrast(mark, surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(theme.primary, theme.primaryForeground)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Pulse card shapes', () => {
  const marks = (count: number) => Array.from({ length: count }, (_, index) => ({ axis: String(index), name: `p${index}`, spoken: `period ${index}` }));
  it('keeps columns for a run of periods and for breakdowns whose names fit', () => {
    expect(pulseShape({ rows: [{ label: 'a', value: 1 }, { label: 'b', value: 2 }], trend: { series: 's', latest: 'l', marks: marks(2) } })).toBe('trend');
    expect(pulseShape({ rows: [{ label: 'Open requests', value: 4 }, { label: 'Awaiting reply', value: 2 }] })).toBe('columns');
  });
  it('shows one figure as a number, a lone period included', () => {
    expect(pulseShape({ rows: [{ label: 'Waiting for review', value: 12 }] })).toBe('figure');
    expect(pulseShape({ rows: [{ label: 'a', value: 1 }], trend: { series: 's', latest: 'l', marks: marks(1) } })).toBe('figure');
  });
  it('draws unnamed-length breakdowns as named bars and whole pairs as goals', () => {
    const long = Array.from({ length: 8 }, (_, index) => ({ label: `Assistance requests number ${index}`, value: index }));
    expect(pulseShape({ rows: long })).toBe('bars');
    const pair = [{ label: 'M · checked in', value: 31, subject: 'M', measure: 'checked in' }, { label: 'M · quorum target', value: 25, subject: 'M', measure: 'quorum target' }];
    expect(pulseShape({ rows: pair, goals: true })).toBe('goals');
    expect(pulseGoals(pair)).toEqual([{ subject: 'M', value: 31, measure: 'checked in', target: 25, targetMeasure: 'quorum target' }]);
    // A broken pair never draws as a goal.
    expect(pulseGoals(pair.slice(0, 1))).toBeNull();
    expect(pulseGoals([pair[0]!, { ...pair[1]!, subject: 'Other' }])).toBeNull();
  });
  it('translates goal words without renaming member-written labels', () => {
    expect(pulseGoalMeasure('read', 'es')).toBe('leyeron');
    expect(pulseGoalMeasure('quorum target', 'es')).toBe('quórum requerido');
    expect(pulseGoalMeasure('read', 'en')).toBe('read');
    // A poll option that reads "read" stays as written in the shared catalogue.
    expect(nativeCatalogLabel('es', 'read')).toBe('read');
    expect(nativeCatalogLabel('es', 'audience')).toBe('audience');
    expect(pulseGoalMeasure('Votes cast', 'es')).toBe('Votos emitidos');
    expect(nativeCatalogLabel('es', 'Vote quorum target')).toBe('Vote quorum target');
  });
  it('keeps the midline of a count chart a whole number', () => {
    expect(pulseScaleTop([37])).toBe(50);
    expect(pulseScaleTop([12, 3])).toBe(16);
    expect(pulseScaleTop([0])).toBe(2);
    expect(pulseScaleTop([1])).toBe(2);
    expect(pulseScaleTop([3])).toBe(4);
  });
  it('ends a chart scale on a round number with about 10% room above the tallest column (#12818, ios-member-175)', () => {
    expect(pulseScaleTop([454, 120])).toBe(500);
    expect(pulseScaleTop([21, 162])).toBe(200);
    expect(pulseScaleTop([67, 33])).toBe(80);
    expect(pulseScaleTop([4.6, 2.1])).toBe(6);
    expect(pulseScaleTop([0.3])).toBe(1.2);
    for (const peak of [1, 7, 19, 99, 101, 999, 12345]) {
      const top = pulseScaleTop([peak]);
      expect(top).toBeGreaterThanOrEqual(peak * 1.1);
      expect(Number.isInteger(top / 2)).toBe(true);
    }
  });
});

// The frame every shown card shares shows once; a real frame
// is never hidden.
describe('the time frame Pulse shows once', () => {
  const card = (period: string) => ({ period });

  it('names the frame every shown card shares', () => {
    expect(sharedPulsePeriod([card('Today'), card('Today'), card('Today')], 0)).toBe('Today');
  });

  it('moves nothing to the top when the cards do not share one', () => {
    expect(sharedPulsePeriod([card('Today'), card('Current filing windows')], 0)).toBeNull();
    expect(sharedPulsePeriod([], 0)).toBeNull();
  });

  it('moves nothing to the top beside a saved chart with its own frame', () => {
    expect(sharedPulsePeriod([card('Today'), card('Today')], 1)).toBeNull();
  });

  it('counts the saved charts a slot draws', () => {
    const charts = [{ id: 'a' }, { id: 'b' }];
    expect(savedPulseChartsDrawn(null, null)).toBe(0);
    expect(savedPulseChartsDrawn(charts, null)).toBe(2);
    expect(savedPulseChartsDrawn(charts, ['b', 'gone'])).toBe(1);
    expect(savedPulseChartsDrawn(charts, [])).toBe(0);
  });

  // Tooling ledger 1496: a chart the catalogue slot does not draw (a member's
  // category filter hides it) does not hold the shared frame back.
  it('counts unpinned charts only while the catalogue slot is shown', () => {
    const charts = [{ id: 'pinned', pinned: true }, { id: 'loose', pinned: false }];
    expect(savedPulseChartsDrawn(charts, null, true)).toBe(2);
    expect(savedPulseChartsDrawn(charts, null, false)).toBe(1);
    expect(savedPulseChartsDrawn([{ id: 'loose', pinned: false }], null, false)).toBe(0);
  });
});

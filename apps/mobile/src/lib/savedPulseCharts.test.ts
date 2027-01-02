import { describe, expect, it } from 'vitest';
import { chartFigures, chartReference, chartShareable, chartSpec, NEW_CHART, savedChart } from './savedPulseCharts';
const ID = '11111111-1111-4111-8111-111111111111';
const spec = { ...NEW_CHART, measure: 'published_actions' as const };
const data = { rows: [{ label: '2026-11', value: 27 }], privacyFloor: 25, withheld: false, countedFrom: 'Recorded sign-ups.' };
describe('portable chart figures', () => {
  it('keeps only published notes for viewers and no context on withheld or non-monthly charts', () => {
    const shared = { month: '2026-11', shared: true, text: 'Election' };
    const privateNote = { ...shared, text: 'Draft', shared: false, revision: 1 };
    const row = { id: ID, title: 'Recorded', spec, scope: 'chapter', owned: false, figures: data, goal: 25, notes: [privateNote, shared] };
    expect(savedChart(row)).toMatchObject({ notes: [shared], goal: 25 });
    expect(savedChart({ ...row, owned: true, notes: [privateNote] })).toMatchObject({ notes: [privateNote] });
    for (const change of [{ figures: { ...data, withheld: true } }, { spec: { ...spec, breakdown: 'meeting' } }, { scope: 'personal' }]) {
      const hidden = savedChart({ ...row, ...change });
      expect(hidden).not.toHaveProperty('notes');
      expect(hidden).not.toHaveProperty('goal');
    }
  });
  it.each([['finishedWeeks', ['2026-10', '2026-12'], '2026-11'], ['finishedMonths', ['2026-10', '2026-11'], '2026-12']])('keeps an owner’s note on a month left out for now (%s), and no other', (finished, months, left) => {
    const note = (month: string) => ({ month, text: 'Election', shared: true, revision: 1 });
    const row = { id: ID, title: 'Recorded', spec, scope: 'chapter', owned: true, notes: [note('2026-10'), note(left), note('2025-10')],
      figures: { ...data, rows: months.map((label) => ({ label, value: 27 })), [finished]: true } };
    expect(savedChart(row).notes).toEqual([note('2026-10'), note(left)]);
    expect(savedChart({ ...row, owned: false, notes: [{ month: left, text: 'Election', shared: true }] }).notes).toEqual([]);
  });
  it('fails closed on malformed data, missing privacy receipts, small cells and locked reads', () => {
    expect(chartFigures(data, spec).rows).toHaveLength(1);
    for (const value of [null, {}, { ...data, privacyFloor: 5 }, { ...data, rows: [{ label: 'month', value: -1 }] }, { ...data, rows: [{ value: 27 }] }, { ...data, rows: Array.from({ length: 401 }, () => ({ label: 'x', value: 27 })) }]) expect(chartFigures(value, spec).rows).toEqual([]);
    expect(chartFigures({ ...data, rows: [{ label: 'month', value: 2 }] }, spec)).toMatchObject({ rows: [], withheld: true });
    expect(chartFigures({ ...data, locked: true }, spec)).toMatchObject({ rows: [], locked: true });
    expect(chartFigures({ ...data, rows: [...data.rows, { label: 'month', value: 0, hidden: true }] }, spec))
      .toMatchObject({ rows: [], withheld: true });
    expect(chartFigures({ ...data, withheld: true }, spec)).toMatchObject({ rows: [], withheld: true, unavailable: false });
    expect(chartFigures({ ...data, rows: [{ label: 'month', value: 1 }] }, NEW_CHART).rows).toHaveLength(1);
  });
  it('validates specs and does not let saved metadata make person charts shareable', () => {
    expect(chartSpec({ ...spec, unitID: ID, caseType: 'Safety', level: 'local' })).toMatchObject({ unitID: ID, caseType: 'Safety', level: 'local' });
    for (const change of [{ version: 2 }, { measure: 'unknown' }, { form: 'unknown' }, { period: '2026-01-01' }, { breakdown: 'person' }, { level: 'unknown' }]) expect(() => chartSpec({ ...spec, ...change })).toThrow();
    expect(() => savedChart({ id: 'bad', title: 'x', spec, scope: 'personal' })).toThrow();
    const chart = savedChart({ id: ID, title: 'Recorded', spec, scope: 'chapter', pinned: false, home: true, owned: true, figures: data });
    expect(chart.home).toBe(false); expect(chartShareable(chart)).toBe(true);
    expect(chartShareable({ ...chart, spec: NEW_CHART })).toBe(false);
    expect(chartShareable({ ...chart, scope: 'personal' })).toBe(false);
    expect(chartShareable({ ...chart, owned: false })).toBe(false);
    expect(chartShareable({ ...chart, figures: { ...chart.figures, locked: true } })).toBe(false);
  });
  it('accepts only the exact opaque marker, never embedded text, URLs or expressions', () => {
    expect(chartReference(`[pulse-chart:${ID}]`)).toBe(ID);
    for (const value of [`before [pulse-chart:${ID}]`, `[pulse-chart:${ID}] after`, `[pulse-chart:${ID}\n]`, 'https://example.invalid/chart', '[pulse-chart:person]']) expect(chartReference(value)).toBeNull();
  });
});

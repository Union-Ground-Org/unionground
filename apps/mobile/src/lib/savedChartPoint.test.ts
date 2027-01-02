import { describe, expect, it } from 'vitest';
import { savedChartPoint } from './savedChartPoint';

const rows = [25, 0, 75].map((value, index) => ({ label: String(index), value }));

describe('selecting a saved chart mark', () => {
  it('matches uneven stacked widths and leaves zeroes and gaps to the table', () => {
    expect(savedChartPoint('stack', rows, 42, 150)).toBe(0);
    expect(savedChartPoint('stack', rows, 81, 150)).toBeNull();
    expect(savedChartPoint('stack', rows, 83, 150)).toBe(2);
    expect(savedChartPoint('stack', rows, 93, 230)).toBeNull();
    expect(savedChartPoint('stack', [rows[1]!], 25, 150)).toBeNull();
  });
  it.each(['bars', 'line'] as const)('selects a zero on the baseline of %s without treating the caption as a point', (form) => {
    expect(savedChartPoint(form, rows, 152, 250)).toBe(1);
    expect(savedChartPoint(form, rows, 292, 110)).toBe(2);
    expect(savedChartPoint(form, rows, 292, 280)).toBeNull();
    expect(savedChartPoint(form, [], 12, 120)).toBeNull();
  });
  it('distinguishes the row heights of meters and tables', () => {
    expect(savedChartPoint('meter', rows, 55, 106)).toBe(2);
    expect(savedChartPoint('table', rows, 55, 106)).toBe(0);
    expect(savedChartPoint('table', rows, 55, 142)).toBe(2);
    expect(savedChartPoint('meter', rows, 55, 142)).toBeNull();
  });
});

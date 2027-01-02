import type { ChartFigures, ChartForm } from './savedPulseCharts';

// SVG coordinates in the saved chart's 320-point viewBox. The overlay
// receives taps in layout points, which vary with the width of the card.
export function savedChartPoint(form: ChartForm, rows: ChartFigures['rows'], x: number, y: number) {
  if (!rows.length || x < 12 || x > 292) return null;
  if (form === 'table' || form === 'meter') {
    const index = Math.floor((y - 90) / (form === 'table' ? 22 : 7));
    return index >= 0 && index < rows.length ? index : null;
  }
  if (form === 'stack') {
    if (y < 145 || y > 209) return null;
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    if (!total) return null;
    let start = 12;
    for (const [index, row] of rows.entries()) {
      const span = 280 * row.value / total;
      if (x >= start && x < start + span - 2) return index;
      start += span;
    }
    return null;
  }
  if (y < 90 || y > 254) return null;
  return Math.min(rows.length - 1, Math.floor((x - 12) * rows.length / 280));
}

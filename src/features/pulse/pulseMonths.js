import { pulseRowsReleased } from "./pulseCharts.js";
import { consecutiveMonths, monthNumber, recentChange } from "./pulseInsights.js";
import { liveNotes } from "./pulseTimeline.js";

// The months of one website chart. A monthly series used to end in the
// month in progress, always. A chart of meeting check-ins (the server marks it
// finishedWeeks) leaves out a month while one of its meetings waits for its week
// to be stored: this month, the month before it, or both. So the series may end
// in a finished month, or miss the one before its last row. A chart of sign-ups
// to a chapter's actions (finishedMonths) always leaves out the running month,
// and only that one: every month it shows is finished. The phone apps still
// read the shared rules in pulseInsights.js and pulseTimeline.js.
const monthLabel = (number) => `${Math.floor((number - 1) / 12)}-${String((number - 1) % 12 + 1).padStart(2, "0")}`;

// Only the month before the last row can be missing inside a series.
function monthLeftOut({ rows, finishedWeeks }) {
  return finishedWeeks === true && rows.length > 1 && consecutiveMonths(rows.slice(0, -1))
    && monthNumber(rows.at(-1).label) === monthNumber(rows.at(-2).label) + 2;
}

export function monthsAvailable({ spec, figures }) {
  return spec?.breakdown === "month" && pulseRowsReleased(figures)
    && (consecutiveMonths(figures.rows) || monthLeftOut(figures));
}

const MONTHS = { "3m": 3, "6m": 6, "12m": 12 };

// Which rows are finished months and which months are left out for now. Null
// when the rows are not a series of months. Everything comes from the server's
// answer, nothing from a clock: a period starts with a month that is never left
// out and ends with the server's own month (private.pulse_chart_values). When
// the rows do not fit their period, `certain` is false: the last month is then
// neither called open nor finished, and no missing month is named.
export function chartMonths(spec, figures) {
  if (!monthsAvailable({ spec, figures })) return null;
  const { rows, finishedWeeks, finishedMonths } = figures;
  const first = monthNumber(rows[0].label);
  const last = monthNumber(rows.at(-1).label);
  if (finishedMonths) {
    const running = monthLabel(last + 1);
    return { certain: true, current: running, finished: rows.length, missing: [{ label: running, running: true }] };
  }
  const current = finishedWeeks ? first + MONTHS[spec.period] - 1 : last;
  const certain = current >= last && current <= last + 2;
  const sent = new Set(rows.map((row) => monthNumber(row.label)));
  return {
    certain,
    current: monthLabel(certain ? current : last),
    finished: certain && current > last ? rows.length : rows.length - 1,
    missing: certain ? [current - 1, current].filter((month) => month > first && !sent.has(month)).map((month) => ({ label: monthLabel(month) })) : [],
  };
}

// Every month a chart covers, those left out for now included. Two charts are
// compared only when this is the same for both: a month that differs outside the
// chosen range means one of the two reads is out of date.
export function monthsCovered(rows, months) {
  return [...rows, ...months.missing].map(({ label }) => label).sort().join();
}

// The change of the finished month at `index`, from the months before it.
// recentChange reads the row before the last, so a next month is put behind it.
export function monthChange(rows, index) {
  if (index < 0) return null;
  return recentChange([...rows.slice(0, index + 1), { label: monthLabel(monthNumber(rows[index].label) + 1), value: 0 }]);
}

// Notes on a chart that leaves out a month: the shared rule asks for a series
// without a gap, so it is asked about the note's own month.
export function websiteNotes(write) {
  const notes = liveNotes(write);
  const only = (chart, month) => monthsAvailable(chart)
    ? { ...chart, figures: { ...chart.figures, rows: chart.figures.rows.filter((row) => row.label === month) } } : chart;
  return {
    ...notes,
    read: (hat, chart, month, audience) => notes.read(hat, only(chart, month), month, audience),
    change: (hat, chart, month, ...rest) => notes.change(hat, only(chart, month), month, ...rest),
    // A month left out for now comes back, and its note with it.
    hasNotes(id, chart) {
      const rows = chart?.figures?.rows ?? [];
      if (!(chart?.figures?.finishedWeeks || chart?.figures?.finishedMonths) || !rows.length) return notes.hasNotes(id, chart);
      const later = [1, 2].map((step) => ({ label: monthLabel(monthNumber(rows.at(-1).label) + step) }));
      const before = { label: monthLabel(monthNumber(rows.at(-1).label) - 1) };
      return notes.hasNotes(id, { ...chart, figures: { ...chart.figures, rows: [...rows, before, ...later] } });
    },
  };
}

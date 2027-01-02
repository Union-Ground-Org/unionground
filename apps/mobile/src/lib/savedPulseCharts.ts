import type { NativeUiKey } from './nativeUiCopy';
import { isSavedNote, MAX_GOAL, noteTextAllowed } from '../../../../src/features/pulse/pulseTimeline.js';
import { monthsAvailable, websiteNotes } from '../../../../src/features/pulse/pulseMonths.js';
import { pulseCount, pulseObject, pulseRows, pulseText, type PulseRow } from './pulseCatalog';
import { pulseSourceText } from '../../../../src/features/pulse/pulseCharts.js';

// One temporary chart file, also removed by startup/session-loss/sign-out cleanup.
export const PULSE_CHART_EXPORT_CACHE_KEY = 'ug-pulse-chart-export-v1';
export const CHART_MEASURES = ['my_actions', 'published_actions', 'meeting_turnout', 'visible_cases'] as const;
export const CHART_FORMS = ['bars', 'line', 'stack', 'meter', 'table'] as const;
export type ChartMeasure = typeof CHART_MEASURES[number];
export type ChartForm = typeof CHART_FORMS[number];
export type ChartSpec = { version: 1; measure: ChartMeasure; breakdown: 'month' | 'meeting' | 'unit'; period: '3m' | '6m' | '12m'; form: ChartForm; level?: 'chapter' | 'local'; unitID?: string; caseType?: string };
export type ChartNote = { month: string; text: string; shared: boolean; revision?: number };
export type SavedChart = { id: string; title: string; scope: 'personal' | 'chapter' | 'organization'; spec: ChartSpec; readOnlySpec?: boolean; pinned: boolean; home: boolean; owned: boolean; figures: ChartFigures; notes?: ChartNote[]; goal?: number | null };
export type ChartFigures = { rows: PulseRow[]; countedFrom: string; floor: number; person: boolean; withheld: boolean; locked: boolean; unavailable: boolean; finishedWeeks?: boolean; finishedMonths?: boolean; period?: ChartSpec['period']; monthly?: boolean };
export const MEASURE_LABELS = { my_actions: 'Your action sign-ups', published_actions: 'Campaign action sign-ups', meeting_turnout: 'Meeting check-ins', visible_cases: 'Issues your role may read' } satisfies Record<ChartMeasure, NativeUiKey>;
export const NEW_CHART: ChartSpec = { version: 1, measure: 'my_actions', breakdown: 'month', period: '12m', form: 'bars' };
export function chartSpec(value: unknown): ChartSpec {
  const row = pulseObject(value);
  if (row.version !== 1 || !CHART_MEASURES.includes(row.measure as ChartMeasure) || !CHART_FORMS.includes(row.form as ChartForm)
    || !['month', 'meeting', 'unit'].includes(pulseText(row.breakdown)) || !['3m', '6m', '12m'].includes(pulseText(row.period))
    || (row.level !== undefined && row.level !== 'chapter' && row.level !== 'local')) throw new Error('Chart specification unavailable.');
  return { version: 1, measure: row.measure as ChartMeasure, form: row.form as ChartForm,
    breakdown: row.breakdown as ChartSpec['breakdown'], period: row.period as ChartSpec['period'],
    ...(row.level === 'chapter' || row.level === 'local' ? { level: row.level } : {}),
    ...(pulseText(row.unitID) ? { unitID: pulseText(row.unitID) } : {}), ...(pulseText(row.caseType) ? { caseType: pulseText(row.caseType) } : {}) };
}
export function chartFigures(value: unknown, spec: ChartSpec): ChartFigures {
  const row = pulseObject(value);
  const floor = Math.max(10, pulseCount(row.privacyFloor) ?? 10);
  const person = spec.measure === 'my_actions';
  const source = pulseRows(row.rows);
  const rows = source.map((item) => ({ label: pulseText(item.label), value: pulseCount(item.value) }));
  const unavailable = !Array.isArray(row.rows) || !pulseText(row.countedFrom) || rows.length > 400
    || rows.some((item) => !item.label || item.value === null)
    || (!person && row.locked !== true && ((row.withheld !== false && row.withheld !== true) || (pulseCount(row.privacyFloor) ?? 0) < 10));
  const withheld = row.withheld === true || source.some(item => item.hidden === true)
    || (!person && rows.some((item) => item.value !== null && item.value > 0 && item.value < floor));
  const locked = row.locked === true;
  return { floor, person, withheld, locked, unavailable, monthly: spec.breakdown === 'month',
    countedFrom: pulseSourceText(pulseText(row.countedFrom), row.finishedWeeks, row.finishedMonths),
    // With the first month, the period tells which month is this one.
    ...(row.finishedWeeks === true ? { finishedWeeks: true, period: spec.period } : {}),
    ...(row.finishedMonths === true ? { finishedMonths: true } : {}),
    rows: unavailable || withheld || locked ? [] : rows.map((item) => ({ label: item.label, value: item.value! })) };
}
export function savedChart(value: unknown): SavedChart {
  const row = pulseObject(value), spec = chartSpec(row.spec);
  // Even pin and Home writes send the whole spec. Like the web builder,
  // protect newer settings without forwarding unvalidated fields to the RPC.
  const raw = pulseObject(row.spec);
  if (!/^[0-9a-f-]{36}$/i.test(pulseText(row.id)) || !pulseText(row.title) || !['personal', 'chapter', 'organization'].includes(pulseText(row.scope))) throw new Error('Saved chart unavailable.');
  const chart: SavedChart = { id: pulseText(row.id), title: pulseText(row.title), scope: row.scope as SavedChart['scope'], spec,
    ...(Object.hasOwn(raw, 'series') || Object.hasOwn(raw, 'comparison') ? { readOnlySpec: true } : {}),
    pinned: row.pinned === true, home: row.pinned === true && row.home === true, owned: row.owned === true, figures: chartFigures(row.figures, spec) };
  if (chart.readOnlySpec || !monthsAvailable(chart) || (!chart.owned && (chart.scope === 'personal' || chart.figures.person))) return chart;
  // A month left out for now comes back, and the owner's note with it: kept here, it
  // holds the chart's measure and audience, as on the website. No month shows it.
  const comesBack = (note: ChartNote) => websiteNotes(null).hasNotes(chart.id, { ...chart, notes: [note] });
  // A viewer gets no revision. Never turn a malformed owner receipt into
  // an editable note, or a private note into a message.
  if (Array.isArray(row.notes)) {
    chart.notes = [];
    for (const { month, text, shared, revision } of pulseRows(row.notes)) {
      if (typeof month !== 'string' || typeof text !== 'string') continue;
      const shown = chart.figures.rows.some(item => item.label === month);
      if (chart.owned && typeof revision === 'number' && typeof shared === 'boolean' && isSavedNote({ month, text, shared, revision })
        && (shown || comesBack({ month, text, shared, revision }))) {
        chart.notes.push({ month, text, shared, revision });
      } else if (shown && !chart.owned && shared === true && revision === undefined && noteTextAllowed(text)) {
        chart.notes.push({ month, text, shared });
      }
    }
  }
  if (typeof row.goal === 'number' && Number.isInteger(row.goal) && row.goal >= 1 && row.goal <= MAX_GOAL) chart.goal = row.goal;
  return chart;
}
export function chartShareable(chart: SavedChart): boolean {
  return chart.owned && chart.scope !== 'personal' && chart.spec.measure !== 'my_actions' && !chart.figures.locked && !chart.figures.unavailable;
}
export function chartReference(body: string): string | null {
  return /^\[pulse-chart:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]$/i.exec(body)?.[1] ?? null;
}

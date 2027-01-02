import { pulseShape, type PulseCard } from './pulseCatalog';
import type { SavedChart } from './savedPulseCharts';

// #13762 (area 3): Pulse's strip above the
// tabs carries Search, This week, and the chart mode (Columns or Trend). A
// control whose chart cannot switch is left off, never drawn doing nothing.

export type PulseChartStyle = 'columns' | 'trend';

/** Matches PLOT in src/components/PulseCatalog.tsx so chart-switch eligibility agrees with what PulseCatalog draws. */
export const PULSE_CHART_PLOT_WIDTH = 270;

function foldPulseQuery(value: string, locale = 'en-US'): string {
  return value.replace(/\u00a0/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase(locale);
}

/** Accent-folded case-insensitive substring check across visible text fields. */
export function pulseTextMatchesQuery(fields: readonly string[], query: string, locale = 'en-US'): boolean {
  const needle = foldPulseQuery(query.trim(), locale);
  if (!needle) return true;
  return foldPulseQuery(fields.join(' '), locale).includes(needle);
}

/** Whether a Pulse card's own heading/subtitle/period matches the search query. */
export function pulseCardMetadataMatchesQuery(card: PulseCard, query: string, locale = 'en-US'): boolean {
  return pulseTextMatchesQuery([card.title, card.subtitle ?? '', card.period], query, locale);
}

/** Accent-folded case-insensitive search over a Pulse card's visible localized labels. */
export function pulseCardMatchesQuery(
  card: PulseCard,
  query: string,
  locale = 'en-US',
  labelFor: (label: string) => string = (label) => label,
): boolean {
  if (!query.trim()) return true;
  // PulseBars and Values use localized period marks only for a complete series.
  const marks = card.trend?.marks;
  const fields = [
    card.title,
    card.subtitle ?? '',
    card.period,
    ...card.rows.flatMap((row) => [row.label, labelFor(row.label)]),
    ...(marks?.length === card.rows.length && !card.unavailable && !card.activityWeek
      ? marks.flatMap(({ name, spoken }) => [name, spoken])
      : []),
  ];
  return pulseTextMatchesQuery(fields, query, locale);
}

/** Accent-folded case-insensitive search over a saved Pulse chart's title, details and row labels. */
export function savedPulseChartMatchesQuery(
  chart: Pick<SavedChart, 'title' | 'figures'>,
  query: string,
  locale = 'en-US',
  detailsText = '',
): boolean {
  if (!query.trim()) return true;
  const fields = [chart.title, detailsText, ...chart.figures.rows.map((row) => row.label)];
  return pulseTextMatchesQuery(fields, query, locale);
}

/** Saved charts actually displayed on a Pulse screen that match the active search query. */
export function matchingSavedPulseCharts(
  charts: readonly SavedChart[] | null | undefined,
  order: readonly string[] | null | undefined,
  catalogueShown: boolean,
  query: string,
  locale = 'en-US',
  detailsFor?: (chart: SavedChart) => string,
): SavedChart[] {
  if (!charts || charts.length === 0) return [];
  const pinned = charts.filter((chart) => chart.pinned);
  const unpinned = catalogueShown ? charts.filter((chart) => !chart.pinned) : [];
  const ordered = (list: SavedChart[]) => (order ? order.flatMap((id) => list.filter((chart) => chart.id === id)) : list);
  const displayed = [...ordered(pinned), ...ordered(unpinned)];
  const trimmed = query.trim();
  return trimmed
    ? displayed.filter((chart) => savedPulseChartMatchesQuery(chart, trimmed, locale, detailsFor?.(chart) ?? ''))
    : displayed;
}

/**
 * Whether at least one drawn Pulse card renders a column/period chart that can
 * switch between Columns and Trend, using the exact localized shape check from
 * PulseCatalog.tsx.
 */
export function pulseCardsHaveChartSwitch(
  cards: readonly PulseCard[],
  labelFor: (label: string) => string = (label) => label,
): boolean {
  return cards.some((card) => {
    if (card.unavailable || card.activityWeek || card.rows.length < 2) return false;
    const shape = pulseShape(card, card.rows.map((row) => labelFor(row.label)), PULSE_CHART_PLOT_WIDTH);
    return shape === 'trend' || shape === 'columns';
  });
}

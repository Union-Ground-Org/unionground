import { consecutiveMonths } from '../../../../src/features/pulse/pulseInsights.js';
import { monthChange } from '../../../../src/features/pulse/pulseMonths.js';
import { nativeUiText, type NativeLanguage } from './nativeUiCopy';
import type { PulseRow } from './pulseCatalog';

type Change = {
  current: PulseRow;
  previous: PulseRow;
  delta: number;
  median?: number;
  unusual?: boolean;
  percent?: number;
};

function monthName(label: string, language: NativeLanguage): string {
  // The label is a bucket, not an instant. The middle of that calendar
  // month in UTC stays in the same month in every display zone.
  return new Date(label + '-15T12:00:00Z').toLocaleDateString(language === 'es' ? 'es-US' : 'en-US',
    { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

// Only call for an explicitly monthly, released series. The last row is the
// month in progress unless `months` (what the server's period tells) says
// otherwise (chartMonths.ts). Nothing later than the point enters its reference.
export function pulseMonthlyChange(rows: PulseRow[], selected: number, language: NativeLanguage, months?: { finished: number; certain: boolean } | null) {
  const complete = months?.finished ?? rows.length - 1;
  if (selected < 0 || selected >= rows.length || !consecutiveMonths(months ? rows.slice(0, Math.max(1, months.finished)) : rows)
    || rows.some((row) => row.hidden || !Number.isSafeInteger(row.value) || row.value < 0)) return null;
  const t = nativeUiText(language);
  const inProgress = selected >= complete;
  const name = monthName(rows[selected]!.label, language);
  // "So far" stands only when the month is certainly still open.
  const label = inProgress && months?.certain !== false ? t('{month} so far', { month: name }) : name;
  const change: Change | null = monthChange(rows, Math.min(selected, complete - 1));
  if (!change) return { label, summary: null };
  const month = monthName(change.current.label, language);
  const previous = monthName(change.previous.label, language);
  const value = change.current.value;
  const before = change.previous.value;
  const delta = change.delta > 0 ? '+' + change.delta : String(change.delta);
  const median = change.median?.toLocaleString(language === 'es' ? 'es-US' : 'en-US');
  // When the selection itself is complete the readout already names it.
  // On the open month, explicitly identify the previous completed month.
  if (change.unusual && median && change.percent !== undefined) {
    const percent = change.percent > 0 ? '+' + change.percent : String(change.percent);
    const summary = inProgress
      ? t('Unusual change in {month}: {value} ({percent}% vs. the prior six-month median of {median}).', { month, value, percent, median })
      : t('Unusual change: {percent}% vs. the prior six-month median of {median}.', { percent, median });
    return { label, summary };
  }
  const summary = inProgress
    ? t('{month}: {value} ({delta} vs. {previous}: {before}).', { month, value, delta, previous, before })
    : t('{delta} vs. {previous}: {before}.', { delta, previous, before });
  return { label, summary };
}

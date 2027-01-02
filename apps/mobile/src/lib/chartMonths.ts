import { pulseRowLabel } from '../../../../src/features/pulse/pulseCharts.js';
import { chartMonths as sharedChartMonths } from '../../../../src/features/pulse/pulseMonths.js';
import { nativeUiText, type NativeLanguage } from './nativeUiCopy';
import type { ChartFigures } from './savedPulseCharts';

// running: a chart of sign-ups leaves this month out because it has not ended.
export type MonthLeftOut = { label: string; running?: boolean };
export type ChartMonths = { certain: boolean; current: string; finished: number; missing: MonthLeftOut[] };

// The website's rule (#15725): which rows are finished months and which months
// the server leaves out for now, from what the server sent and never a clock.
export function chartMonths(figures: ChartFigures): ChartMonths | null {
  return figures.monthly ? sharedChartMonths({ breakdown: 'month', period: figures.period }, figures) as ChartMonths | null : null;
}

// A month the chart leaves out for now. It never says when the month returns.
export function monthsLeftOutText({ certain, missing }: Pick<ChartMonths, 'certain' | 'missing'>, language: NativeLanguage): string | null {
  const t = nativeUiText(language);
  if (!certain) return t('The newest month may still be missing because its weekly count is not done yet.');
  return missing.map(({ label, running }): string => {
    const month: string = pulseRowLabel(label, language);
    return running ? t('{month} is left out for now because the month has not ended yet.', { month })
      : t('{month} is left out for now because its weekly count is not done yet.', { month });
  }).join(' ') || null;
}

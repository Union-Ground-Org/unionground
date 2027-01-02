import { adjustedWorkloadPeriod } from '../../../../src/lib/workloadPeriod.js';
import { nativeUiText, type NativeLanguage } from './nativeUiCopy';

export function workloadPeriodNote(report: unknown, language: NativeLanguage): string | null {
  const adjusted = adjustedWorkloadPeriod(report, language);
  const t = nativeUiText(language);
  if (adjusted) return t('Adjusted period: {start} to {end} · {band} contributors. Excluded from comparisons and forecasts.', adjusted);
  return report && typeof report === 'object' && 'reason' in report && report.reason === 'history_unavailable'
    ? t('Report history is unavailable while a new reporting period is established.') : null;
}

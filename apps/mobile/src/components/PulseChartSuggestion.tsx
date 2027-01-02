import { chartSuggestion } from '../../../../src/features/pulse/pulseInsights.js';
import type { ChartFigures, ChartSpec } from '../lib/savedPulseCharts';
import { useNativeUi } from '../lib/useNativeUi';
import { Body, Button } from './ui';

export function PulseChartSuggestion({ spec, figures, onApply }: {
  spec: ChartSpec;
  figures: ChartFigures;
  onApply: (form: 'line' | 'bars') => void;
}) {
  const { t } = useNativeUi();
  const form = chartSuggestion(spec, figures);
  if (!form || form === spec.form || figures.rows.some((row) => row.hidden)) return null;
  return <>
    <Body fitWords>{form === 'line'
      ? t('A line makes it easier to follow changes from month to month.')
      : t('Bars compare groups without suggesting a trend over time.')}</Body>
    <Button fitWords keepPill variant="secondary" label={form === 'line' ? t('Use line chart') : t('Use bars')}
      onPress={() => onApply(form)} />
  </>;
}

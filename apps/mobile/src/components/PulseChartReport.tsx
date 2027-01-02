import { Fragment, forwardRef, useState, type PropsWithChildren } from 'react';
import { PixelRatio, Platform, View } from 'react-native';
import Svg, { Rect, Text as SvgText } from 'react-native-svg';
import { PULSE_FLOOR, pulseRowLabel, pulseRowsReleased } from '../../../../src/features/pulse/pulseCharts.js';
import { plainLines } from '../../../../src/lib/pdfPages.js';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { MEASURE_LABELS, chartShareable, type SavedChart } from '../lib/savedPulseCharts';
import { useTheme } from '../theme/ThemeProvider';
import { chartPalette } from '../theme/chartPalette';
import { typeface } from '../theme/typeface';
import { chartMonths } from '../lib/chartMonths';
import { SAVED_CHART_WIDTH, savedChartCaption, savedChartHeight, savedChartSourceText, savedChartTitleLift } from './SavedChartGraphic';

function exportBlock(chart: SavedChart) {
  const { figures } = chart;
  if (!chartShareable(chart) || figures.person || figures.withheld || figures.rows.some(row => row.hidden)) {
    return 'private';
  }
  if (!figures.rows.length) return 'empty';
  if (figures.rows.some(row => !Number.isSafeInteger(row.value) || row.value < 0)) return 'invalid';
  return pulseRowsReleased(figures) ? null : 'minimum';
}

export function chartExportable(chart: SavedChart) {
  return exportBlock(chart) === null;
}

export function chartExportReason(chart: SavedChart, lang: NativeLanguage) {
  const t = nativeUiText(lang);
  switch (exportBlock(chart)) {
    case 'private': return t('This chart can’t be exported because its figures are hidden for privacy.');
    case 'empty': return t('No recorded figures in this period.');
    case 'invalid': return t('Chart could not be verified. Refresh and try again.');
    case 'minimum': return t('An export needs at least {floor} people in each nonzero group.', { floor: Math.max(PULSE_FLOOR, chart.figures.floor) });
    case null: return undefined;
  }
}

// Only project the fresh saved-chart read. A board filter, a temporary
// comparison and a note are not part of the chart's export contract.
export function chartReport(chart: SavedChart, lang: NativeLanguage, organization: string, scope: string, stamp: string) {
  if (!chartExportable(chart)) return null;
  const { figures, spec } = chart;
  const t = nativeUiText(lang);
  const months = chartMonths(figures);
  const open = months ? (months.certain ? months.finished : figures.rows.length) : figures.rows.length - 1;
  const rows = figures.rows.map(({ label, value }, i) => {
    if (spec.breakdown !== 'month') return { label, value };
    const month: string = pulseRowLabel(label, lang);
    return { label: i >= open ? t('{month} so far', { month }) : month, value };
  });
  const measure = spec.measure === 'published_actions' && spec.level === 'local'
    ? t('Local action sign-ups') : t(MEASURE_LABELS[spec.measure]);
  // The scope line already has the saved period and breakdown.
  const period = spec.breakdown === 'month' ? [rows[0]!.label, ...(rows.length > 1 ? [rows.at(-1)!.label] : [])].join(' – ') : '';
  return {
    lang, rows, heading: [organization, t('Pulse'), stamp].join(' · '), title: chart.title,
    detail: [measure, period].filter(Boolean).join(' · '), scope,
    source: t('Counted from: {source}', { source: savedChartSourceText(figures.countedFrom, lang) }),
    labelHeader: t('Period or group'), valueHeader: t('Count'), measure: spec.measure,
  };
}

type Report = NonNullable<ReturnType<typeof chartReport>>;
// iOS creates a display-scale bitmap from the requested points but draws
// into the SVG's *mounted bounds*. Keep those equal and scale only its
// parent for the preview. Android renders directly into the requested pixels.
type Size = { width: number; height: number };
export function chartRasterSize(chart: SavedChart, lang: NativeLanguage, slide: boolean): Size {
  if (slide) {
    const density = Platform.OS === 'ios' ? PixelRatio.get() : 1;
    return { width: 1920 / density, height: 1080 / density };
  }
  const width = Platform.OS === 'ios' ? 640 : 1280;
  const height = savedChartHeight(savedChartCaption(chart.figures.countedFrom, lang).length) + savedChartTitleLift(chart.title);
  return { width, height: width * height / SAVED_CHART_WIDTH };
}

export function ChartExportFrame({ size, children }: PropsWithChildren<{ size: Size | null }>) {
  const [width, setWidth] = useState(0);
  if (!size || Platform.OS !== 'ios') return <>{children}</>;
  return <View onLayout={event => setWidth(event.nativeEvent.layout.width)}
    style={{ width: '100%', aspectRatio: size.width / size.height, overflow: 'hidden' }}>
    <View style={{ ...size, position: 'absolute', top: 0, left: 0, transformOrigin: 'top left',
      transform: [{ scale: width / size.width }] }}>
      {children}
    </View>
  </View>;
}

// Never shrink a slide to an illegible size, ellipsize a row or cut the
// source. Budget conservatively for the embedded fonts on both platforms.
export function chartSlide(report: Report) {
  if (report.rows.length > 18) return null;
  const lines: { value: string; y: number; size: number; bold: boolean }[] = [];
  let top = 40;
  for (const [value, size, bold] of [
    [report.heading, 26, false], [report.title, 48, true], [report.detail, 30, true], [report.scope, 26, false],
  ] as const) {
    const wrapped: string[] = plainLines(value, size, 1540);
    for (const line of wrapped) {
      lines.push({ value: line, y: top + size, size, bold });
      top += size + 12;
    }
    top += 6;
  }
  const source: string[] = plainLines(report.source, 26, 1540);
  const bottom = 1010 - source.length * 35;
  const step = (bottom - top) / report.rows.length;
  if (step < 36) return null;
  const size = Math.min(34, Math.floor(step * 0.68));
  if (report.rows.some(row => plainLines(row.label, size, 680).length !== 1)) return null;
  source.forEach((value, index) => lines.push({ value, y: bottom + 35 * (index + 1), size: 26, bold: false }));
  const peak = Math.max(1, ...report.rows.map(row => row.value));
  const span = 900 - String(peak).length * size;
  if (span < 480) return null;
  return { report, lines, top, step, peak, size, span };
}

export const PulseChartSlide = forwardRef<Svg, { slide: NonNullable<ReturnType<typeof chartSlide>> }>(
  function PulseChartSlide({ slide }, ref) {
    const theme = useTheme();
    const colors = chartPalette(theme);
    const { report, lines, top, step, peak, size, span } = slide;
    const color = colors[report.measure === 'visible_cases' ? 2 : report.measure === 'meeting_turnout' ? 1 : 0];
    return <View style={{ width: '100%', aspectRatio: 16 / 9 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg ref={ref} width="100%" height="100%" viewBox="0 0 1920 1080">
        <Rect width={1920} height={1080} fill={theme.card} />
        <Rect width={1920} height={16} fill={color} />
        {lines.map((line, i) => <SvgText key={i} x={80} y={line.y} fill={theme.foreground} fontSize={line.size}
          {...(line.size === 48 ? typeface.heading : line.bold ? typeface.controlStrong : typeface.body)}>{line.value}</SvgText>)}
        {report.rows.map(({ label, value }, i) => {
          const y = top + (i + 0.5) * step;
          return <Fragment key={i}>
            <SvgText x={80} y={y + size / 3} fill={theme.foreground} fontSize={size} {...typeface.body}>{label}</SvgText>
            <Rect x={880} y={y - size / 2} width={span * value / peak} height={size} fill={color} />
            <SvgText x={1840} y={y + size / 3} textAnchor="end" fill={theme.foreground} fontSize={size} {...typeface.controlStrong}>{value}</SvgText>
          </Fragment>;
        })}
      </Svg>
    </View>;
  },
);

import { useState } from 'react';
import { View, type ViewStyle } from 'react-native';
import Svg, { Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';

import { Body, Button, Heading } from './ui';
import { arrivalLength, columnProgress, drawnPoints, lineProgress } from '../lib/chartArrival';
import { paretoHeights, type ParetoFigures, type ParetoUse } from '../lib/chartKindsShared';
import { formatShareText as formatShare, paretoChartCopy, paretoSentenceText } from '../lib/paretoChartCopy';
import { useChartArrival } from '../lib/useChartArrival';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { chartPalette } from '../theme/chartPalette';

// The Pareto chart on the phone (#13175; standards list 2.11), the website's
// twin (src/components/charts/ParetoChart.jsx) from the same figures, with the
// same words held as native copy (paretoChartCopy.ts):
// bars largest first in series 1 and the running share as a line in series 2,
// both in percent of the total on the one scale, the numbers in ink, and one sentence naming the few
// categories that make up most of the total. A category under the small-group
// floor keeps a dashed Hidden slot with its reason. It arrives once and holds
// still under Reduce Motion (useChartArrival); a table of the same numbers is
// one tap away.

const HEIGHT = 140;
const PLOT = 280;
// Under the plot: the bars' numbers.
const TICKS = 22;
const SCALE = [100, 50, 0];
// The top and bottom steps stand on their own grid lines, as the middle one does.
const ON_ITS_LINE: Readonly<Record<number, ViewStyle>> = { 100: { transform: [{ translateY: '-36%' }] }, 0: { transform: [{ translateY: '50%' }] } };

// #13433: like the website's ParetoCard, a card that owns its figures' read
// passes its state: while they load it says so, and when they cannot load it
// says so and offers Try again.
type Props = { use: ParetoUse; arrivalKey: string; title?: string; status?: 'ready' | 'loading' | 'error'; figures?: ParetoFigures | null; onRetry?: () => void };

export function ParetoChart(props: Props) {
  const { language } = useNativeUi();
  const copy = paretoChartCopy(language, props.use);
  const heading = props.title ?? copy.title;
  if (props.status === 'loading' || props.status === 'error') {
    return <View style={{ gap: 6 }}>
      <Heading level={3} fitWords>{heading}</Heading>
      {props.status === 'loading'
        ? <View accessibilityLiveRegion="polite"><Body muted>{copy.loading}</Body></View>
        : <>
          <Body accessibilityRole="alert">{copy.error}</Body>
          {props.onRetry ? <Button label={copy.retry} variant="secondary" onPress={props.onRetry} /> : null}
        </>}
    </View>;
  }
  return props.figures ? <ParetoFiguresChart figures={props.figures} use={props.use} arrivalKey={props.arrivalKey} heading={heading} /> : null;
}

function ParetoFiguresChart({ figures, use, arrivalKey, heading }: { figures: ParetoFigures; use: ParetoUse; arrivalKey: string; heading: string }) {
  const { language } = useNativeUi();
  const theme = useTheme();
  const palette = chartPalette(theme);
  const copy = paretoChartCopy(language, use);
  const [table, setTable] = useState(false);
  // The scale is as tall as the drawn plot, not as its own words.
  const [plotHeight, setPlotHeight] = useState<number | undefined>(undefined);
  const slots = [...figures.bars.map((row) => ({ ...row, hidden: false as const })), ...figures.hidden.map((row) => ({ ...row, hidden: true as const }))];
  const { ref, elapsed } = useChartArrival(table || !slots.length ? null : arrivalKey, arrivalLength({ columns: figures.bars.length, line: true }));

  // #13710: a chart that would let a small group be worked out is not drawn.
  if (figures.withheld) {
    return <View style={{ gap: 6 }}>
      <Heading level={3} fitWords>{heading}</Heading>
      <Body muted>{copy.withheld(figures.floor)}</Body>
    </View>;
  }

  if (!slots.length) {
    return <View style={{ gap: 6 }}>
      <Heading level={3} fitWords>{heading}</Heading>
      <Body muted>{copy.empty}</Body>
    </View>;
  }

  const sentence = figures.bars.length ? paretoSentenceText(figures, language, use) : copy.allHidden(figures.floor);
  const step = PLOT / slots.length;
  const heights = paretoHeights(figures);
  const top = 4;
  const y = (share: number) => HEIGHT - (share / 100) * (HEIGHT - top);
  const points = figures.bars.length === 1
    ? [{ x: step * 0.15, y: y(100) }, { x: step * 0.85, y: y(100) }]
    : heights.map(({ line }, index) => ({ x: (index + 0.5) * step, y: y(line) }));
  const number = (value: number) => value.toLocaleString(language);
  const figureText = (row: (typeof slots)[number]) => (row.hidden
    ? copy.hiddenReason(figures.floor)
    : `${number(row.value)} · ${copy.shareOf(row.share)} · ${copy.soFar(formatShare(row.cumulative, language))}`);
  // The table's lines, and what a screen reader says for the drawing: nothing inside it is read on its own.
  const inWords = (row: (typeof slots)[number]) => (row.hidden
    ? `${row.label}: ${copy.hiddenReason(figures.floor)}`
    : `${row.label}: ${copy.count} ${number(row.value)}, ${copy.share} ${copy.shareOf(row.share)}, ${copy.cumulative} ${formatShare(row.cumulative, language)}`);

  return <View style={{ gap: 10 }}>
    <Heading level={3} fitWords>{heading}</Heading>
    <Button label={table ? copy.showChart : copy.showTable} variant="quiet" selected={table} onPress={() => setTable((value) => !value)} />
    {table ? <View accessibilityRole="list" style={{ gap: 6 }}>
      {slots.map((row) => <Body key={row.key} accessibilityRole="text">{inWords(row)}</Body>)}
    </View> : <View ref={ref} accessible accessibilityRole="image" accessibilityLabel={`${heading}. ${copy.kind}, ${copy.categories(slots.length)}. ${slots.map((row) => inWords(row).replace(/\.$/u, '')).join('. ')}. ${sentence}`} style={{ gap: 8 }}>
      {/* #15602: the scale has a column as wide as its own words, so larger text
          narrows the plot and never puts the percent sign on a line of its own. */}
      <View style={{ width: '100%', flexDirection: 'row', gap: 4 }}>
        <View style={{ flex: 1, minWidth: 0, alignSelf: 'flex-start', aspectRatio: PLOT / (HEIGHT + TICKS) }} onLayout={({ nativeEvent }) => setPlotHeight(nativeEvent.layout.height)}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${PLOT} ${HEIGHT + TICKS}`}>
          {SCALE.map((share) => <Line key={share} x1={0} x2={PLOT} y1={y(share)} y2={y(share)} stroke={theme.mutedForeground} strokeOpacity={0.35} strokeWidth={1} />)}
          {slots.map((row, index) => {
            const x = index * step + step * 0.15;
            if (row.hidden) return <Rect key={row.key} x={x} y={top} width={step * 0.7} height={HEIGHT - top} fill="none" stroke={theme.mutedForeground} strokeWidth={1.5} strokeDasharray="4 3" />;
            const grown = (HEIGHT - y(heights[index]!.bar)) * columnProgress(elapsed, index, figures.bars.length);
            return <Rect key={row.key} x={x} y={HEIGHT - grown} width={step * 0.7} height={grown} fill={palette[0]} />;
          })}
          {slots.map((row, index) => <SvgText key={`tick-${row.key}`} x={(index + 0.5) * step} y={HEIGHT + 16} fontSize={12} textAnchor="middle" fill={theme.mutedForeground}>{index + 1}</SvgText>)}
          {figures.bars.length > 0
            ? <Polyline fill="none" stroke={palette[1]} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round"
              points={drawnPoints(points, lineProgress(elapsed)).map((point) => `${point.x},${point.y}`).join(' ')} />
            : null}
        </Svg>
        </View>
        <View pointerEvents="none" style={{ height: plotHeight && plotHeight * HEIGHT / (HEIGHT + TICKS), justifyContent: 'space-between', alignItems: 'flex-end' }}>
          {SCALE.map((share) => <Body key={share} muted numberOfLines={1} maxFontSizeMultiplier={1.4} style={ON_ITS_LINE[share]}>{formatShare(share, language)}</Body>)}
        </View>
      </View>
      {slots.map((row, index) => <Body key={row.key} muted={row.hidden}>{`${index + 1}. ${row.label} — ${figureText(row)}`}</Body>)}
      {figures.bars.length > 0 ? <Body muted>{figures.hidden.length ? copy.scaleShown : copy.scale}</Body> : null}
    </View>}
    <Body>{sentence}</Body>
  </View>;
}

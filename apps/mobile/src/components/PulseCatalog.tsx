import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Modal } from './AdaptiveModal';
import { Text } from './Text';
import Svg, { Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Body, Button, Card, Heading } from './ui';
import { PulseActivityHeatmap } from './PulseActivityHeatmap';
import { PulseBandLegend } from './PulseBandLegend';
import { SheetSafeArea } from './SheetSafeArea';
import { StatusPill } from './StatusPill';
import { arrivalLength, columnProgress } from '../lib/chartArrival';
import { keepSlashedWords, pulseRowRoom, wrapRowLabel } from '../lib/lineBreaks';
import { useTextScale } from '../lib/textScale';
import type { NativeUiText } from '../lib/nativeUiCopy';
import { chartComparison, PULSE_BAR_AXIS_FONT_SIZE, pulseBarAxisLabels, pulseGoalMeasure, pulseGoals, pulseRowName, pulseScaleTop, pulseShape, pulseTier, type PulseCard, type PulseComparison, type PulseGoal, type PulseRow, type PulseShape, type PulseTrend } from '../lib/pulseCatalog';
import type { PulseChartStyle } from '../lib/pulseStrip';
import { spokenCardFigures } from '../lib/spokenPulse';
import { useNativeUi } from '../lib/useNativeUi';
import { useReduceMotion } from '../lib/reduceMotion';
import { useChartArrival } from '../lib/useChartArrival';
import { useTheme } from '../theme/ThemeProvider';
import { pulsePalette } from '../theme/pulsePalette';
import { statusTonePair } from '../theme/statusRamp';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

import { typeface } from '../theme/typeface';
// The Pulse card frame, as the Pulse design's Mock A draws it
// (UX-UNIONGROUND-NATIVE-MEMBER-PULSE-CARDS-AS-MOCK-A-20261115), without an ordinal number:
// the title and its line, a headline
// figure for a run of periods, columns in series green with the newest one in
// ink, every number in ink, the privacy line and a key. The member, steward and
// leadership Pulse share it.

const PLOT = 270;
const AXIS = 22;

/** One column, rounded at the top only, standing on the baseline. */
function columnPath(x: number, base: number, width: number, height: number): string {
  if (height <= 0) return '';
  const r = Math.min(4, width / 2, height);
  return `M${x},${base} v${-(height - r)} a${r},${r} 0 0 1 ${r},${-r} h${width - 2 * r} a${r},${r} 0 0 1 ${r},${r} v${height - r} z`;
}

/** Grid steps a reader can say: whole numbers when the data is whole. */
function tick(value: number): string {
  return String(Number.isInteger(value) ? value : Number(value.toFixed(1)));
}

export function PulseBars({ rows, trend, comparison, expanded = false, arrivalKey, partsOfTotal = false, chartStyle = 'columns' }: { rows: readonly PulseRow[]; trend?: PulseTrend; comparison?: PulseComparison; expanded?: boolean; arrivalKey?: string; partsOfTotal?: boolean; chartStyle?: PulseChartStyle }) {
  const theme = useTheme();
  const { catalogLabel, t } = useNativeUi();
  // Arrives once, the first time it is seen (lib/chartArrival.ts).
  const { ref, elapsed } = useChartArrival(arrivalKey ?? null, arrivalLength({ columns: rows.length }));
  const colors = pulsePalette(theme);
  const marks = trend && trend.marks.length === rows.length ? trend.marks : null;
  const compared = chartComparison(rows, trend, comparison);
  const h = expanded ? 220 : 140;
  // A run of periods writes its newest figure above its column: leave it room.
  const top = marks ? 22 : 12;
  // App-owned category names are localized before layout, so the axis, the
  // values list and the spoken name agree; member-authored names (chapter
  // and event titles inside composite labels) are not catalogue keys and
  // pass through unchanged (R-K10).
  const names = rows.map((row, index) => marks ? marks[index]!.spoken : pulseRowName(row, catalogLabel));
  // A breakdown names each bar on the axis when the names fit whole (#9341).
  const axisLabels = marks ? null : pulseBarAxisLabels(rows.map((row, index) => ({ ...row, label: names[index]! })), PLOT);
  const axisLines = axisLabels ? Math.max(...axisLabels.map((lines) => lines.length)) : 0;
  const base = h - (axisLabels ? 14 + axisLines * 10 : AXIS);
  const peak = Math.max(1, ...rows.map((row) => row.value), ...(compared?.values ?? []));
  // Record 12818 (ios-member-178): parts of one total (a poll) are drawn against that total.
  const total = rows.reduce((sum, row) => sum + Math.max(0, row.value), 0);
  const max = marks ? pulseScaleTop([peak]) : partsOfTotal && !compared && total > 0 ? pulseScaleTop([total]) : pulseScaleTop(rows.map((row) => row.value));
  const gap = PLOT / Math.max(1, rows.length);
  const bar = Math.min(22, gap * (marks ? 0.56 : 0.65));
  const last = rows.length - 1;
  const label = rows.map((row, index) => row.hidden ? `${names[index]!}: ${t('Hidden')}` : compared
    ? `${names[index]!}: ${compared.series} ${row.value}, ${compared.label} ${compared.values[index]}`
    : `${names[index]!}: ${row.value}`).join('. ');
  const comparisonY = (value: number) => base - (base - top) * value / max - 5;
  const trendMode = chartStyle === 'trend';
  const trendSegments = (() => {
    if (!trendMode) return [] as string[];
    const segments: string[] = [];
    let current: string[] = [];
    rows.forEach((row, index) => {
      if (row.hidden) {
        if (current.length > 0) { segments.push(current.join(' ')); current = []; }
        return;
      }
      const x = (index + 0.5) * gap;
      const y = base - (base - top) * row.value / max * columnProgress(elapsed, index, rows.length);
      current.push(`${current.length === 0 ? 'M' : 'L'}${x},${y}`);
    });
    if (current.length > 0) segments.push(current.join(' '));
    return segments;
  })();
  return <View ref={ref} testID={trendMode ? 'pulse-chart-trend' : 'pulse-chart-columns'} accessible accessibilityRole="image" accessibilityLabel={label} style={{ width: '100%', aspectRatio: 320 / h }}>
    <Svg viewBox={`0 0 320 ${h}`} width="100%" height="100%" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {[0, 0.5, 1].map((part) => {
        const y = base - part * (base - top);
        const value = marks ? Math.round(max * part) : max * part;
        return <Grid key={part} y={y} value={tick(value)} />;
      })}
      {compared ? <Path d={compared.values.map((value, index) => `${index ? 'L' : 'M'}${(index + 0.5) * gap},${comparisonY(value)}`).join(' ')}
        fill="none" stroke={theme.mutedForeground} strokeWidth={1.5} strokeDasharray="3 4" /> : null}
      {trendMode ? <>
        {trendSegments.map((d, segIndex) => (
          <Path key={`trend-line-${segIndex}`} d={d} fill="none" stroke={colors.series[0]} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
        ))}
        {rows.map((row, index) => {
          const x = index * gap + (gap - bar) / 2;
          if (row.hidden) return <Rect key={`${row.label}-${index}`} x={x} y={top} width={bar} height={base - top} fill="none" stroke={theme.mutedForeground} strokeWidth={1.5} strokeDasharray="4 3" />;
          const cx = (index + 0.5) * gap;
          const cy = base - (base - top) * row.value / max * columnProgress(elapsed, index, rows.length);
          const newest = Boolean(marks) && !compared && index === last;
          return <Rect key={`${row.label}-${index}`} x={cx - 4} y={cy - 4} width={8} height={8} rx={4} fill={newest ? theme.foreground : colors.series[0]} />;
        })}
      </> : rows.map((row, index) => {
        const x = index * gap + (gap - bar) / 2;
        // Record 12818 (ios-coordinator-205), standards 2.11: a withheld period keeps
        // its slot as the dashed Hidden outline the Pareto chart draws (#13175).
        if (row.hidden) return <Rect key={`${row.label}-${index}`} x={x} y={top} width={bar} height={base - top} fill="none" stroke={theme.mutedForeground} strokeWidth={1.5} strokeDasharray="4 3" />;
        const height = (base - top) * row.value / max * columnProgress(elapsed, index, rows.length);
        const newest = Boolean(marks) && !compared && index === last;
        return <Path key={`${row.label}-${index}`} d={columnPath(x, base, bar, height)} fill={newest ? theme.foreground : colors.series[0]} />;
      })}
      {compared?.values.map((value, index) => {
        const x = (index + 0.5) * gap, y = comparisonY(value), width = String(value).length * 7 + 10;
        return <SvgBadge key={index} x={x} y={y} width={width} value={value} />;
      })}
      {marks ? <>
        {compared || rows[last]!.hidden ? null : <SvgText x={last * gap + gap / 2} y={base - (base - top) * rows[last]!.value / max * columnProgress(elapsed, last, rows.length) - 6} fontSize={11} fontWeight="600" fill={theme.foreground} textAnchor="middle">{rows[last]!.value}</SvgText>}
        {marks.map((mark, index) => <SvgText key={`axis-${index}`} x={index * gap + gap / 2} y={h - 6} fontSize={10} fill={theme.mutedForeground} textAnchor="middle">{mark.axis}</SvgText>)}
      </> : axisLabels ? axisLabels.map((lines, index) => lines.map((line, lineIndex) => <SvgText key={`axis-${index}-${lineIndex}`} x={index * gap + gap / 2} y={base + 13 + lineIndex * 10} fontSize={PULSE_BAR_AXIS_FONT_SIZE} fill={theme.mutedForeground} textAnchor="middle">{line}</SvgText>)) : null}
    </Svg>
  </View>;
}

function SvgBadge({ x, y, width, value }: { x: number; y: number; width: number; value: number }) {
  const theme = useTheme();
  return <>
    <Rect x={x - width / 2} y={y - 8} width={width} height={16} rx={8} fill={theme.muted} />
    <SvgText x={x} y={y + 4} fontSize={10} fontWeight="700" fill={theme.foreground} textAnchor="middle">{value}</SvgText>
  </>;
}

function Grid({ y, value }: { y: number; value: string }) {
  const theme = useTheme();
  // A light grid, as Mock A draws it. The package's grid is fill-2 #E3DED1; the
  // phone palette has no fill-2 token, so this uses the app's muted #E2DCCB, a
  // near match and not the same value.
  return <><Line x1={0} x2={PLOT} y1={y} y2={y} stroke={theme.muted} strokeWidth={1} /><SvgText x={318} y={y + 4} fontSize={11} fill={theme.foreground} textAnchor="end">{value}</SvgText></>;
}

function Values({ rows, trend, comparison }: { rows: readonly PulseRow[]; trend?: PulseTrend; comparison?: PulseComparison }) {
  const theme = useTheme();
  const { catalogLabel, t } = useNativeUi();
  const marks = trend && trend.marks.length === rows.length ? trend.marks : null;
  const compared = chartComparison(rows, trend, comparison);
  const room = pulseRowRoom(useTextScale(), useWindowDimensions().width);
  return <View style={styles.values}>{rows.map((row, index) => {
    const name = marks ? marks[index]!.spoken : pulseRowName(row, catalogLabel);
    if (row.hidden || row.words !== undefined) {
      const said = row.words === undefined || row.hidden ? t('Hidden') : row.words;
      return <View key={`${row.label}-${index}`} style={styles.valueRow} accessible accessibilityLabel={`${name}: ${said}`}>
        <Text style={[styles.valueLabel, room.name, { color: theme.foreground }]}>{wrapRowLabel(name)}</Text>
        <Text style={[styles.small, styles.said, room.figure, { color: row.words === undefined ? theme.mutedForeground : theme.foreground }]}>{keepSlashedWords(said)}</Text>
      </View>;
    }
    if (compared) {
      const detail = `${compared.series} ${row.value} · ${compared.label} ${compared.values[index]}`;
      return <View key={`${row.label}-${index}`} style={styles.bar} accessible accessibilityLabel={`${name}: ${detail}`}>
        <Text style={[styles.valueLabel, { color: theme.foreground }]}>{wrapRowLabel(name)}</Text>
        <Text style={[styles.small, { color: theme.mutedForeground }]}>{detail}</Text>
      </View>;
    }
    return <View key={`${row.label}-${index}`} style={styles.valueRow} accessible accessibilityLabel={`${name}: ${row.value}`}>
      <Text style={[styles.valueLabel, room.name, { color: theme.foreground }]}>{wrapRowLabel(name)}</Text>
      <Text style={[styles.value, { color: theme.foreground }]}>{row.value}</Text>
    </View>;
  })}</View>;
}

/** The newest period's figure and name, when the rows are a run of periods. */
function headline(card: PulseCard): { figure: number | string; name: string } | null {
  if (card.hero && !card.unavailable) return card.hero;
  const marks = card.trend?.marks;
  const row = card.rows[card.rows.length - 1];
  if (card.unavailable || !row || row.hidden || !marks || marks.length !== card.rows.length || chartComparison(card.rows, card.trend, card.comparison)) return null;
  return { figure: row.value, name: marks[marks.length - 1]!.name };
}

/** How this card draws, from the names the reader will see. */
function useCardShape(card: PulseCard | null): PulseShape | null {
  const { catalogLabel } = useNativeUi();
  return card ? pulseShape(card, card.rows.map((row) => pulseRowName(row, catalogLabel)), PLOT) : null;
}

/** One figure needs no chart: the number, then what it counts. */
function Figure({ row }: { row: PulseRow }) {
  const theme = useTheme();
  const { catalogLabel } = useNativeUi();
  const name = pulseRowName(row, catalogLabel);
  return <View style={styles.figure} accessible accessibilityLabel={`${name}: ${row.value}`}>
    <Text style={[styles.figureValue, { color: theme.foreground }]}>{row.value}</Text>
    <Text style={[styles.figureName, { color: theme.mutedForeground }]}>{name}</Text>
  </View>;
}

/** A bar's fill and, for a goal, its target mark, as shares of the track. */
function Track({ fill, mark, color }: { fill: number; mark?: number; color: string }) {
  const theme = useTheme();
  return <View style={[styles.track, { backgroundColor: theme.muted }]}>
    <View style={[styles.fill, { width: `${Math.max(0, Math.min(1, fill)) * 100}%`, backgroundColor: color }]} />
    {mark === undefined ? null : <View style={[styles.mark, { left: `${Math.max(0, Math.min(1, mark)) * 100}%`, backgroundColor: theme.foreground }]} />}
  </View>;
}

/** A breakdown whose names do not fit under columns: each bar under its own name. */
function NamedBars({ rows, arrivalKey, healthScores = false, partsOfTotal = false }: { rows: readonly PulseRow[]; arrivalKey: string; healthScores?: boolean; partsOfTotal?: boolean }) {
  const theme = useTheme();
  const { catalogLabel, t } = useNativeUi();
  const colors = pulsePalette(theme);
  const { ref, elapsed } = useChartArrival(arrivalKey, arrivalLength({ columns: rows.length }));
  const room = pulseRowRoom(useTextScale(), useWindowDimensions().width);
  // #12818: a health score is out of 100, so 71 fills 71% of the track and
  // takes its band's colour from the legend; counts still scale to their peak.
  // Record 12818 (ios-member-178): a poll's options are parts of one total,
  // so each is drawn as its share of the votes cast.
  const max = healthScores ? 100 : partsOfTotal ? rows.reduce((sum, row) => sum + Math.max(0, row.value), 0) || 1 : Math.max(...rows.map((row) => row.value), 0) || 1;
  const fillColor = (value: number) => healthScores ? colors.tiers[pulseTier(value).index] ?? colors.series[0] : colors.series[0];
  return <View ref={ref} style={styles.bars}>{rows.map((row, index) => {
    const name = pulseRowName(row, catalogLabel);
    // Standards 2.11: a group under the floor keeps its place as a dashed Hidden slot.
    if (row.hidden) return <View key={`${row.label}-${index}`} style={styles.bar} accessible accessibilityLabel={`${name}: ${t('Hidden')}`}>
      <View style={styles.valueRow}>
        <Text style={[styles.valueLabel, room.name, { color: theme.foreground }]}>{wrapRowLabel(name)}</Text>
        <Text style={[styles.small, { color: theme.mutedForeground }]}>{t('Hidden')}</Text>
      </View>
      <View style={[styles.track, styles.hiddenTrack, { borderColor: theme.mutedForeground }]} />
    </View>;
    return <View key={`${row.label}-${index}`} style={styles.bar} accessible accessibilityLabel={`${name}: ${row.value}`}>
      <View style={styles.valueRow}>
        <Text style={[styles.valueLabel, room.name, { color: theme.foreground }]}>{wrapRowLabel(name)}</Text>
        <Text style={[styles.value, { color: theme.foreground }]}>{row.value}</Text>
      </View>
      <Track fill={row.value / max * columnProgress(elapsed, index, rows.length)} color={fillColor(row.value)} />
    </View>;
  })}</View>;
}

/** Figure-and-target pairs: one bar per pair, the target marked in ink. */
function GoalBars({ goals, arrivalKey }: { goals: readonly PulseGoal[]; arrivalKey: string }) {
  const theme = useTheme();
  const { t, language } = useNativeUi();
  const colors = pulsePalette(theme);
  const { ref, elapsed } = useChartArrival(arrivalKey, arrivalLength({ columns: goals.length }));
  const word = (measure: string) => pulseGoalMeasure(measure, language);
  const scale = Math.max(1, ...goals.flatMap((goal) => [goal.value, goal.target]));
  return <View ref={ref} style={styles.bars}>
    {goals.map((goal, index) => {
      const measure = word(goal.measure), targetMeasure = word(goal.targetMeasure);
      const detail = t('{value} {measure} · {targetMeasure} {target}', { value: goal.value, measure, targetMeasure, target: goal.target });
      return <View key={`${goal.subject}-${index}`} style={styles.bar} accessible accessibilityLabel={goal.subject ? `${goal.subject}: ${detail}` : detail}>
        {goal.subject ? <Text style={[styles.valueLabel, { color: theme.foreground }]}>{goal.subject}</Text> : null}
        <Track fill={goal.value / scale * columnProgress(elapsed, index, goals.length)} mark={goal.target / scale} color={colors.series[0]} />
        <Text style={[styles.small, { color: theme.mutedForeground }]}>
          <Text style={[styles.goalValue, { color: theme.foreground }]}>{goal.value}</Text> {measure} · {targetMeasure} {goal.target}
        </Text>
      </View>;
    })}
    <View style={styles.foot}>
      <Key color={colors.series[0]} label={word(goals[0]!.measure)} />
      <Key color={theme.foreground} label={word(goals[0]!.targetMeasure)} mark />
    </View>
  </View>;
}

function CardFigures({ card, expanded, t, chartStyle = 'columns' }: { card: PulseCard; expanded?: boolean; t: NativeUiText; chartStyle?: PulseChartStyle }) {
  const shape = useCardShape(card);
  const { language, regionalFormats } = useNativeUi();
  const theme = useTheme();
  const colors = pulsePalette(theme);
  const compared = chartComparison(card.rows, card.trend, card.comparison);
  if (card.unavailable) return <Body muted>{card.message ?? t('These figures could not be loaded. Refresh to try again.')}</Body>;
  if (card.activityWeek) return <PulseActivityHeatmap week={card.activityWeek} language={language} formats={regionalFormats} />;
  // A run of periods reads from its columns (Mock A) and its headline. One
  // figure is shown as a number. Pairs are bars with their target marked. A
  // breakdown keeps named columns when every name fits under its column
  // (#9341), and otherwise draws each bar under its own name.
  let figures: ReactNode = null;
  if (card.rows.length) {
    if (shape === 'figure') figures = headline(card) ? null : <Figure row={card.rows[0]!} />;
    // Different measures never share a scale: the card lists each by name (item 14 A).
    else if (shape === 'list') figures = <Values rows={card.rows} />;
    else if (shape === 'goals') figures = <GoalBars goals={pulseGoals(card.rows)!} arrivalKey={`pulse-card:${card.id}${expanded ? ':expanded' : ''}`} />;
    // Health scores carry their band key inside the card, on one row (item 5 A).
    else if (shape === 'bars') figures = <>{card.healthScores ? <PulseBandLegend language={language} /> : null}<NamedBars rows={card.rows} healthScores={card.healthScores} partsOfTotal={card.partsOfTotal} arrivalKey={`pulse-card:${card.id}${expanded ? ':expanded' : ''}`} /></>;
    else figures = <>
      <PulseBars rows={card.rows} trend={card.trend} comparison={card.comparison} expanded={expanded} partsOfTotal={card.partsOfTotal} chartStyle={chartStyle} arrivalKey={`pulse-card:${card.id}${expanded ? ':expanded' : ''}`} />
      {compared ? <View style={styles.foot}>
        <Key color={colors.series[0]} label={compared.series} />
        <Text style={[styles.small, { color: theme.mutedForeground }]}>{compared.label}</Text>
      </View> : null}
      {shape === 'trend' ? null : <Values rows={card.rows} />}
    </>;
  }
  return <>
    {figures}
    {card.waiting && card.rows.length ? <WaitingFigure waiting={card.waiting} t={t} /> : null}
    {card.message ? <Body muted>{keepSlashedWords(card.message)}</Body> : null}
  </>;
}

/** A count that waits on the reader: an amber figure with its words, never a bar (item 8 A). */
function WaitingFigure({ waiting, t }: { waiting: NonNullable<PulseCard['waiting']>; t: NativeUiText }) {
  const theme = useTheme();
  const { catalogLabel } = useNativeUi();
  const { ink } = statusTonePair(theme, 'due');
  const words = catalogLabel(waiting.words);
  return <View style={styles.waiting} accessible accessibilityLabel={`${waiting.value} ${words}, ${t('Waiting on you')}`}>
    <View style={styles.figure}>
      <Text style={[styles.figureValue, { color: ink }]}>{waiting.value}</Text>
      <Text style={[styles.figureName, { color: theme.foreground }]}>{words}</Text>
    </View>
    <StatusPill label={t('Waiting on you')} tone="due" />
  </View>;
}

function Key({ color, label, mark = false }: { color: string; label: string; mark?: boolean }) {
  const theme = useTheme();
  return <View style={styles.key}><View style={[mark ? styles.keyMark : styles.swatch, { backgroundColor: color }]} /><Text style={[styles.small, { color: theme.mutedForeground }]}>{label}</Text></View>;
}

/** Large text sizes put the figure under the title, so the title keeps its width. */
const STACK_FONT_SCALE = 1.3;

function Headline({ figure, name, stacked }: { figure: number | string; name: string; stacked: boolean }) {
  const theme = useTheme();
  return <View style={stacked ? styles.heroStacked : styles.hero}>
    <Text style={[styles.heroFigure, { color: theme.foreground }]}>{figure}</Text>
    <Text style={[styles.small, stacked ? null : styles.heroName, { color: theme.mutedForeground }]}>{name}</Text>
  </View>;
}

export function PulseCatalogCard({ card, onOpen, sharedPeriod = null, footerAction, chartStyle = 'columns' }: {
  card: PulseCard; onOpen: () => void;
  /** The time frame the page shows once under its title (sharedPulsePeriod); this card then leaves it out. */
  sharedPeriod?: string | null;
  /** A quiet text button in the card's foot, such as Load older weeks (item 6 A). */
  footerAction?: { label: string; onPress: () => void; busy?: boolean } | null;
  chartStyle?: PulseChartStyle;
}) {
  const theme = useTheme();
  const { t, catalogLabel, language, regionalFormats } = useNativeUi();
  const stacked = useWindowDimensions().fontScale > STACK_FONT_SCALE;
  const lead = headline(card);
  const colors = pulsePalette(theme);
  const shape = useCardShape(card);
  const single = !lead && !card.unavailable && shape === 'figure' ? card.rows[0]! : null;
  // A lone period has no chart behind it, and keeps its full spoken name (with the year).
  const lonePeriod = lead && shape === 'figure' ? card.trend?.marks[0]?.spoken ?? lead.name : null;
  // The name already leads with a headline or a lone figure; other cards say theirs as the button's value.
  // A headline that is not a run of periods ("1 of 2 worksites") still has its rows to say.
  // Either way the note under the figures (a trend's direction, a week withheld) is said too.
  const spoken = (lead && !card.hero) || single ? card.message ?? '' : spokenCardFigures(card, language, t, catalogLabel, regionalFormats);
  const value = spoken ? { text: spoken } : undefined;
  const name = card.hero && lead
    ? t('{title}. {figure} {name}. Expand details', { title: card.title, name: lead.name, figure: lead.figure })
    : lonePeriod
    ? t('{title}. {figure} in {period}. Expand details', { title: card.title, figure: lead!.figure, period: lonePeriod })
    : lead
    ? t('{title}. {figure} in {period}. Expand chart', { title: card.title, figure: lead.figure, period: lead.name })
    : single
      ? t('{title}. {name}: {figure}. Expand details', { title: card.title, name: catalogLabel(single.label), figure: single.value })
      : t('{title}. Expand chart', { title: card.title });
  const pressedScale = ({ pressed }: { pressed: boolean }) => ({ transform: [{ scale: pressed ? 0.99 : 1 }] });
  const content = <>
    <View style={styles.heading}>
      {/* Cards carry no ordinal number. */}
      <View style={styles.title}>
        {/* No word breaks mid-word beside the headline at large sizes (#6929). */}
        <Heading level={3} fitWords>{card.title}</Heading>{card.subtitle || card.period !== sharedPeriod ? <Text style={[styles.small, { color: theme.mutedForeground }]}>{card.period === sharedPeriod && card.subtitleWithoutPeriod ? card.subtitleWithoutPeriod : card.subtitle ?? catalogLabel(card.period)}</Text> : null}
        {lead && stacked ? <Headline figure={lead.figure} name={lead.name} stacked /> : null}
      </View>
      {lead && !stacked ? <Headline figure={lead.figure} name={lead.name} stacked={false} /> : null}
    </View>
    <CardFigures card={card} t={t} chartStyle={chartStyle} />
    {card.privacy ? <Text style={[styles.small, { color: theme.mutedForeground }]}>{card.privacy}</Text> : null}
    <View style={styles.foot}>
      {lead && card.trend ? <><Key color={colors.series[0]} label={card.trend.series} /><Key color={theme.foreground} label={card.trend.latest} /></> : null}
      <Text style={[styles.small, styles.expand, { color: theme.mutedForeground }]}>{t('Tap to expand ›')}</Text>
    </View>
  </>;
  if (!footerAction) {
    return <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityValue={value} onPress={onOpen} style={pressedScale}>
      <Card>{content}</Card>
    </Pressable>;
  }
  // #13699 r1: a card with a footer button keeps the button beside its expand
  // area, not inside it. A button inside the expand Pressable is folded into
  // that one element on iPhone, where VoiceOver cannot reach it on its own.
  return <Card>
    <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityValue={value} onPress={onOpen} style={(state) => [styles.cardBody, pressedScale(state)]}>
      {content}
    </Pressable>
    <Button label={footerAction.label} variant="quiet" busy={footerAction.busy} onPress={footerAction.onPress} />
  </Card>;
}

export function PulseExpandSheet({ card, onClose, chartStyle }: { card: PulseCard | null; onClose: () => void; chartStyle?: PulseChartStyle }) {
  const reduceMotion = useReduceMotion();
  if (!card) return null;
  return <Modal visible animationType={reduceMotion ? 'none' : 'slide'} presentationStyle="pageSheet" onRequestClose={onClose} accessibilityViewIsModal>
    <SheetSafeArea><ExpandedCard card={card} onClose={onClose} chartStyle={chartStyle} /></SheetSafeArea>
  </Modal>;
}

function ExpandedCard({ card, onClose, chartStyle = 'columns' }: { card: PulseCard; onClose: () => void; chartStyle?: PulseChartStyle }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { t, catalogLabel, language, regionalFormats } = useNativeUi();
  const [table, setTable] = useState(false);
  const shape = useCardShape(card);
  const lead = headline(card);
  // Bars that already sit under their names, and a lone figure, are their own table.
  const tableToggle = !card.unavailable && (Boolean(card.activityWeek) || shape === 'trend' || shape === 'columns');
  return <ScrollView style={{ backgroundColor: theme.card }} contentContainerStyle={[styles.sheet, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg, paddingLeft: insets.left + spacing.lg, paddingRight: insets.right + spacing.lg }]}>
      <Button label={tableToggle ? t('Close chart') : t('Close')} variant="secondary" onPress={onClose} />
      <Body muted>{catalogLabel(card.period)}</Body>
      <Heading fitWords whole>{card.title}</Heading>
      {card.subtitle ? <Body muted>{card.subtitle}</Body> : null}
      {lead ? <Text style={[styles.heroFigure, { color: theme.foreground }]}>{lead.figure} <Text style={[styles.small, { color: theme.mutedForeground }]}>{lead.name}</Text></Text> : null}
      {table && tableToggle
        ? card.activityWeek ? <PulseActivityHeatmap week={card.activityWeek} language={language} formats={regionalFormats} showTable /> : <Values rows={card.rows} trend={card.trend} comparison={card.comparison} />
        : <CardFigures card={card} expanded t={t} chartStyle={chartStyle} />}
      {tableToggle ? <Button label={table ? t('Chart view') : t('Table view')} variant="secondary" onPress={() => setTable((value) => !value)} /> : null}
      <Heading level={3}>{t('Counted from')}</Heading><Body>{card.countedFrom}</Body>
      <Heading level={3}>{t('What this does not count')}</Heading><Body>{card.notCounted}</Body>
      {card.privacy ? <Body muted>{card.privacy}</Body> : null}
    </ScrollView>;
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  title: { flex: 1, minWidth: 0, gap: 2 },
  hero: { flexShrink: 0, maxWidth: '40%', alignItems: 'flex-end' },
  heroStacked: { marginTop: spacing.xs },
  heroFigure: { fontSize: 28, lineHeight: 32, ...typeface.controlStrong, fontVariant: ['tabular-nums'] },
  heroName: { textAlign: 'right' },
  small: { fontSize: 13, lineHeight: 18 },
  foot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md },
  // The expand area of a card with a footer button keeps the card's own gap.
  cardBody: { gap: spacing.sm },
  key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 12, height: 12, borderRadius: 3 },
  keyMark: { width: 3, height: 14, borderRadius: 1.5 },
  figure: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, flexWrap: 'wrap' },
  figureValue: { fontSize: 40, lineHeight: 46, ...typeface.controlStrong, fontVariant: ['tabular-nums'] },
  figureName: { flexShrink: 1, fontSize: 16, lineHeight: 22 },
  // Bars 12 apart, a label 4 from its own bar.
  bars: { gap: 12 },
  bar: { gap: 4 },
  track: { height: 10, borderRadius: 5, justifyContent: 'center' },
  hiddenTrack: { borderWidth: 1.5, borderStyle: 'dashed' },
  said: { flexShrink: 1, marginLeft: 'auto', textAlign: 'right' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 5 },
  mark: { position: 'absolute', top: -4, bottom: -4, width: 3, marginLeft: -1.5, borderRadius: 1.5 },
  goalValue: { fontSize: 15, ...typeface.controlStrong, fontVariant: ['tabular-nums'] },
  expand: { marginLeft: 'auto' },
  values: { gap: spacing.xs },
  // #12874 area 7 (ios-advisor-117): the figure sits on the name's first line,
  // not midway down a name that wraps; the padding keeps a one-line row 32 tall.
  valueRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.md, paddingVertical: 5, alignItems: 'baseline' },
  valueLabel: { flex: 1, fontSize: 14, lineHeight: 20 },
  value: { marginLeft: 'auto', fontSize: 18, ...typeface.controlStrong, fontVariant: ['tabular-nums'] },
  waiting: { gap: spacing.xs, alignItems: 'flex-start' },
  sheet: { padding: spacing.lg, gap: spacing.md, minHeight: minimumTouchTarget },
});

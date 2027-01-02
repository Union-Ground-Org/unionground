import { forwardRef, useId, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, View, type ViewStyle } from 'react-native';
import { PressableScale } from './PressableScale';
import { elevation } from '../theme/elevation';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { savedChartPoint } from '../lib/savedChartPoint';
import { spokenSentences } from '../lib/spokenPulse';
import { chartMonths, monthsLeftOutText } from '../lib/chartMonths';
import { pulseMonthlyChange } from '../lib/pulseMonthlyChange';
import { pulseRowLabel } from '../../../../src/features/pulse/pulseCharts.js';
import { Text } from './Text';
import { FittedText } from './FittedText';
import Svg, { Circle, Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';
import { Body } from './ui';
import { acrossLine, arrivalLength, barProgress, columnProgress, drawnPoints, followProgress, lineProgress } from '../lib/chartArrival';
import type { ChartFigures, ChartForm } from '../lib/savedPulseCharts';
import { nativeUiText, type NativeLanguage, type NativeUiKey } from '../lib/nativeUiCopy';
import { useChartArrival } from '../lib/useChartArrival';
import { useNativeUi } from '../lib/useNativeUi';
import { useTextScale } from '../lib/textScale';
import { useTheme } from '../theme/ThemeProvider';
import { chartPalette } from '../theme/chartPalette';

import { typeface } from '../theme/typeface';
const chartSourceDescriptions: readonly NativeUiKey[] = [
  'Recorded sign-ups.',
  'Your recorded collective-action sign-ups, grouped by {zone} calendar month. Other people and product analytics are excluded.',
  'Recorded sign-ups to published collective actions for this campaign. Private drafts, cancelled actions and product analytics are excluded.',
  'Recorded sign-ups to published collective actions for your organization. Private drafts, cancelled actions and product analytics are excluded.',
  'Recorded sign-ups to published collective actions for this campaign in months that have ended. Private drafts, cancelled actions and product analytics are excluded.',
  'Recorded sign-ups to published collective actions for your organization in months that have ended. Private drafts, cancelled actions and product analytics are excluded.',
  'Recorded check-ins at non-cancelled campaign meetings that have started. RSVPs and unrecorded attendance are excluded.',
  'Recorded check-ins at non-cancelled authorized meetings in your organization that have started. RSVPs and unrecorded attendance are excluded.',
  'Recorded check-ins at non-cancelled campaign meetings in weeks that have ended. RSVPs and unrecorded attendance are excluded.',
  'Recorded check-ins at non-cancelled authorized meetings in your organization in weeks that have ended. RSVPs and unrecorded attendance are excluded.',
  'Recorded issues in this campaign that your current staff role may read. Restricted or hidden issues outside that scope are excluded. Counts describe filings, not outcomes.',
  'Recorded issues in your organization that your current staff role may read. Restricted or hidden issues outside that scope are excluded. Counts describe filings, not outcomes.',
];
const chartSourceUnitNote = 'Units use current workplace details shared with Admins; private or unmatched details remain unassigned.';
const chartSourceUnitSuffixes = [
  ' Units use current workplace details shared with administrators; private or unmatched details remain unassigned.',
  ` ${chartSourceUnitNote}`,
];

// Match the known RPC descriptions as whole sentences, with its optional
// scope prefix and unit note. Names in the prefix and unknown source copy are
// supplied data and retain their wording.
export function savedChartSourceText(source: string, language: NativeLanguage): string {
  if (language === 'en') return source;
  const english = nativeUiText('en');
  const t = nativeUiText(language);
  const suffix = chartSourceUnitSuffixes.find((note) => source.endsWith(note));
  const main = suffix ? source.slice(0, -suffix.length) : source;

  for (const description of chartSourceDescriptions) {
    const original = english(description, { zone: 'Eastern' }); // fixed-zone: matches wording from the existing saved-chart RPC.
    if (main !== original && !main.endsWith(`. ${original}`)) continue;
    const prefix = main.slice(0, -original.length);
    const scope = /^(?:Case type: (.+?)\. )?(?:Unit: (.+)\. )?$/s.exec(prefix);
    if (!scope) return source;
    return [
      scope[1] ? t('Issue type: {name}.', { name: scope[1] }) : '',
      scope[2] ? t('Unit: {name}.', { name: scope[2] }) : '',
      t(description, { zone: 'ET' }), // fixed-zone: matches the RPC's month buckets.
      suffix ? t(chartSourceUnitNote) : '',
    ].filter(Boolean).join(' ');
  }
  return source;
}

// Ledger 827: the "Counted from" caption is drawn whole. It wraps at word
// boundaries into lines of at most 40 characters (a word longer than a line is
// split), and the picture grows below its fixed parts to fit every line, so no
// clause of the source sentence (or its unit note) is dropped. The shared
// picture keeps the drawing's proportions at 1,280 pixels wide.
export const SAVED_CHART_CAPTION_LINE = 40;
export const SAVED_CHART_WIDTH = 320;
const CAPTION_TOP = 380, CAPTION_STEP = 20, CAPTION_BOTTOM = 24, MIN_HEIGHT = 480;
export function savedChartCaptionLines(caption: string, width = SAVED_CHART_CAPTION_LINE): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of caption.trim().split(/\s+/).filter(Boolean)) {
    for (let rest = word; rest;) {
      const room = line ? width - line.length - 1 : width;
      if (rest.length <= room) { line = line ? `${line} ${rest}` : rest; rest = ''; }
      else if (!line) { lines.push(rest.slice(0, width)); rest = rest.slice(width); }
      else { lines.push(line); line = ''; }
    }
  }
  if (line) lines.push(line);
  return lines;
}
export function savedChartHeight(captionLineCount: number, compact = false): number {
  const content = CAPTION_TOP + Math.max(0, captionLineCount - 1) * CAPTION_STEP;
  return compact ? content + spacing.sm : Math.max(MIN_HEIGHT, content + CAPTION_BOTTOM);
}
// #14614: a word's width inside the drawing, in ems of the phone's bold system
// face and a little over, so capitals and wide letters count for what they take.
const letterEm = (letter: string): number => /[MWmw@%]/.test(letter) ? 0.9 : /[\p{Lu}&+=~#]/u.test(letter) ? 0.74 : /[iljtfrI.,:;'’·|!() -]/.test(letter) ? 0.38 : 0.6;
export const drawnWidth = (text: string, size: number): number => size * [...text].reduce((sum, letter) => sum + letterEm(letter), 0);
const DRAWN_ROOM = SAVED_CHART_WIDTH - 24;

// A meeting's or a workplace's full name stands in the value rows. Inside the
// drawing a name too long for its line ends in an ellipsis, not at the edge.
export function drawnName(label: string, size: number, after = ''): string {
  if (drawnWidth(label + after, size) <= DRAWN_ROOM) return label;
  const letters = [...label];
  while (letters.length > 1 && drawnWidth(`${letters.join('')}…${after}`, size) > DRAWN_ROOM) letters.pop();
  return `${letters.join('').trimEnd()}…`;
}

// A picture names its chart in full. A title past its first line used to be cut
// ("Asistencia a reuniones ext"); it now takes the lines it needs and the
// picture grows above its fixed parts by as much.
const TITLE_SIZE = 20, TITLE_STEP = 24;
export function savedChartTitleLines(title: string): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of title.trim().split(/\s+/).filter(Boolean)) {
    if (line && drawnWidth(`${line} ${word}`, TITLE_SIZE) <= DRAWN_ROOM) { line = `${line} ${word}`; continue; }
    if (line) lines.push(line);
    line = '';
    // A word longer than a line is split, as in the caption.
    for (const letter of word) {
      if (line && drawnWidth(line + letter, TITLE_SIZE) > DRAWN_ROOM) { lines.push(line); line = ''; }
      line += letter;
    }
  }
  if (line) lines.push(line);
  return lines;
}
export const savedChartTitleLift = (title: string): number => Math.max(0, savedChartTitleLines(title).length - 1) * TITLE_STEP;

// The caption the picture draws for a chart's source text. Every recorded
// source sentence needs at most 13 lines; the supplied case type and unit
// names are the only open-ended part, so a caption past 20 lines (784 high)
// ends its last line with an ellipsis rather than growing without bound.
export const SAVED_CHART_CAPTION_MAX_LINES = 20;
export function savedChartCaption(source: string, language: NativeLanguage): string[] {
  const lines = savedChartCaptionLines(nativeUiText(language)('Counted from: {source}', { source: savedChartSourceText(source, language) }));
  if (lines.length <= SAVED_CHART_CAPTION_MAX_LINES) return lines;
  const kept = lines.slice(0, SAVED_CHART_CAPTION_MAX_LINES);
  kept[kept.length - 1] = `${kept[kept.length - 1]!.slice(0, SAVED_CHART_CAPTION_LINE - 1).trimEnd()}…`;
  return kept;
}

// arrivalKey names the chart for its one arrival (lib/chartArrival.ts).
// A picture made to be sent is always drawn
// finished, so the image never captures a chart halfway in.
export const SavedChartGraphic = forwardRef<Svg, {
  figures: ChartFigures; form: ChartForm; title: string; period?: string; level?: 'chapter' | 'local';
  picture?: boolean; embedded?: boolean; arrivalKey?: string;
  monthDetail?: (row: ChartFigures['rows'][number]) => ReactNode;
  link?: { index: number | null; select: (label: string) => void; sharedLabels: ReadonlySet<string> } | null;
}>(function SavedChartGraphic({ figures, form, title, period, level, picture = false, embedded = false, arrivalKey, link, monthDetail }, ref) {
  const { t, language } = useNativeUi();
  const theme = useTheme();
  const textScale = useTextScale();
  const [series] = chartPalette(theme);
  const marks = Math.min(figures.rows.length, 24);
  const arrival = useChartArrival(picture || form === 'table' ? null : arrivalKey ?? null,
    arrivalLength(form === 'line' ? { line: true } : form === 'bars' ? { columns: marks } : { bars: marks }));
  const { elapsed } = arrival;
  const width = useRef(0);
  const [selection, setSelection] = useState<{ rows: ChartFigures['rows']; index: number } | null>(null);
  const announce = useAccessibilityAnnouncementQueue(useId() + ':' + (arrivalKey ?? '') + ':' + language
    + ':' + (figures.locked || figures.withheld || figures.unavailable || picture ? 'hidden' : 'shown'));
  if (figures.locked) return <Body fitWords>{t('Complete the quarterly survey to see these figures.')}</Body>;
  if (figures.withheld) return <Body fitWords>{t(figures.finishedWeeks || figures.finishedMonths
    ? 'Withheld: a group, or the difference from another count, is under {floor} people.'
    : 'Withheld: at least one group has fewer than {floor} people.', { floor: figures.floor })}</Body>;
  if (figures.unavailable) return <Body fitWords>{t('Figures didn’t load. Refresh to try again.')}</Body>;
  const all = figures.rows;
  const inspect = !picture && all.length > 1;
  const months = picture ? null : chartMonths(figures);
  const leftOut = months && monthsLeftOutText(months, language);
  const contextAt = (at: number) => inspect && figures.monthly ? pulseMonthlyChange(all, at, language, months) : null;
  const localIndex = !link && selection?.rows === all ? selection.index : figures.monthly ? all.length - 1 : 0;
  const index = inspect ? link?.index ?? localIndex : 0;
  const context = contextAt(index);
  const limit = form === 'table' ? 9 : 24;
  const offset = Math.floor(index / limit) * limit;
  const rows = all.slice(offset, offset + limit);
  const point = index - offset;
  // On a by-month chart a bucket ("2026-07") is shown and spoken as "Jul 2026",
  // as on the website; meeting and unit labels stay as sent, even one named like
  // a month. Selection keeps the raw label.
  const shown = (label: string): string => figures.monthly ? pulseRowLabel(label, language) : label;
  const readout = (at: number, label = shown(all[at]!.label)) => t('{position} of {count} · {label}: {value}', {
    position: at + 1, count: all.length, label, value: all[at]!.value,
  });
  const linkStatus = (at: number) => link && (link.sharedLabels.has(all[at]!.label)
    ? t('Selection linked to other charts.') : t('No other visible chart matches this selection.'));
  function select(at: number, speak = true) {
    const next = (at + all.length) % all.length;
    if (link) link.select(all[next]!.label);
    else setSelection({ rows: all, index: next });
    if (speak) {
      const selected = contextAt(next);
      announce(spokenSentences(readout(next, selected?.label), selected?.summary, linkStatus(next)));
    }
  }
  const max = Math.max(1, ...all.map((row) => row.value));
  const total = all.reduce((sum, row) => sum + row.value, 0);
  const gap = 280 / Math.max(1, rows.length);
  const y = (value: number) => 250 - 140 * value / max;
  const points = rows.map((row, index) => ({ x: 12 + (index + 0.5) * gap, y: y(row.value) }));
  const stackSum = rows.reduce((sum, row) => sum + row.value, 0);
  const stackScale = 280 / Math.max(1, picture ? total : stackSum);
  const caption = figures.person
    ? t('Your own figures · personal · sharing disabled')
    : t('Each count covers at least {floor} people · a breakdown with a smaller part is hidden', { floor: figures.floor });
  const spokenFigures = all.length ? all.map((row) => `${shown(row.label)}: ${row.value}`).join('. ') : t('No recorded figures');
  const periodLabel = period ? t('Last {months} calendar months · {zone} · {scope}', {
    months: period.replace('m', ''),
    zone: 'ET', // Matches the calendar-month buckets returned by the saved-chart RPC.
    scope: t(figures.person ? 'You' : level === 'local' ? 'Organization' : 'Campaign'),
  }) : null;
  const privacyLabel = figures.person
    ? t('Personal · sharing disabled')
    : t('At least {floor} people per count · smaller groups hidden', { floor: figures.floor });
  const privacyLines = language === 'es' && !figures.person ? privacyLabel.replace(' · ', ' ·\n').split('\n') : [privacyLabel];
  const resultLabel = !total ? t('No recorded figures in this period.')
    : form === 'meter' ? t('Each bar relative to the largest category ({max})', { max })
      : t('{total} recorded entries · {count} categories', { total, count: all.length });
  const resultLines = language === 'es' && form === 'meter'
    ? resultLabel.match(/.{1,45}(?:\s|$)/g) ?? [resultLabel]
    : [resultLabel];
  // Cards and the editor already render the full title and source as
  // native text. Keep both inside the SVG for a self-contained picture.
  const framed = embedded && !picture;
  const captionLines = framed ? [] : savedChartCaption(figures.countedFrom, language);
  const lift = framed ? 0 : savedChartTitleLift(title);
  const top = framed ? 34 : -lift;
  const height = framed ? 360 - top : savedChartHeight(captionLines.length, inspect) + lift;
  const step = (direction: -1 | 1) => (
    <PressableScale accessibilityRole="button"
      accessibilityLabel={direction < 0 ? t('Previous value in {title}', { title }) : t('Next value in {title}', { title })}
      resting={elevation.level0} pressedFill={theme.secondary} onPress={() => select(index + direction)}
      style={{ width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill, borderWidth: 1,
        borderColor: theme.border, backgroundColor: theme.card, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={20} height={20} viewBox="0 0 20 20" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Polyline points={direction < 0 ? '13,4 7,10 13,16' : '7,4 13,10 7,16'} stroke={theme.foreground} strokeWidth={2} fill="none" />
      </Svg>
    </PressableScale>
  );
  return <View>
    <View ref={arrival.ref} accessible accessibilityRole={inspect ? 'adjustable' : 'image'}
      accessibilityLabel={inspect ? spokenSentences(title, resultLabel, caption) : spokenSentences(title, spokenFigures, caption)}
      // Words only: TalkBack reads a min, max and now first, as a bare "12".
      accessibilityValue={inspect ? { text: spokenSentences(readout(index, context?.label), context?.summary, link?.index != null && linkStatus(index)) } : undefined}
      accessibilityActions={inspect ? [{ name: 'increment' }, { name: 'decrement' }] : undefined}
      onAccessibilityAction={({ nativeEvent }) => {
        if (!inspect) return;
        // VoiceOver reads the new value of an adjusted element; TalkBack says nothing by itself.
        const speak = Platform.OS === 'android';
        if (nativeEvent.actionName === 'increment') select(Math.min(all.length - 1, index + 1), speak);
        if (nativeEvent.actionName === 'decrement') select(Math.max(0, index - 1), speak);
      }}
      style={{ width: '100%', aspectRatio: SAVED_CHART_WIDTH / height }}>
      <Svg ref={ref} width="100%" height="100%" viewBox={`0 ${top} ${SAVED_CHART_WIDTH} ${height}`} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Rect y={top} width={SAVED_CHART_WIDTH} height={height} fill={theme.card} />
        {!framed && savedChartTitleLines(title).map((line, index) => <SvgText key={index} x={12} y={32 - lift + index * TITLE_STEP} fill={theme.foreground} fontSize={TITLE_SIZE} fontWeight="700">{line}</SvgText>)}
        {privacyLines.map((line, index) => <SvgText key={index} x={12} y={privacyLines.length === 1 ? 58 : 51 + index * 14} fill={theme.mutedForeground} fontSize={12}>{line}</SvgText>)}
        {periodLabel ? <SvgText x={12} y={80} fill={theme.foreground} fontSize={12}>{periodLabel}</SvgText> : null}
        {form === 'table' ? rows.slice(0, 9).map((row, index) => <SvgText key={index} x={12} y={100 + index * 22} fill={theme.foreground} fontSize={14}>{drawnName(shown(row.label), 14, `: ${row.value}`)}: {row.value}</SvgText>) : form === 'stack' ? rows.map((row, index) => {
          const before = rows.slice(0, index).reduce((sum, item) => sum + item.value, 0);
          return <Rect key={index} x={12 + stackScale * before} y={145} width={Math.max(0, stackScale * row.value - 2) * barProgress(elapsed, index, rows.length)} height={64} fill={series} />;
        }) : form === 'line' ? <>
          <Polyline fill="none" stroke={series} strokeWidth={4} points={drawnPoints(points, lineProgress(elapsed)).map((point) => `${point.x},${point.y}`).join(' ')} />
          {points.map((point, index) => <Circle key={index} cx={point.x} cy={point.y} r={5} fill={series} opacity={followProgress(elapsed, acrossLine(point.x, points[0]!.x, points[points.length - 1]!.x))} />)}
        </> : rows.map((row, index) => form === 'meter'
          ? <Rect key={index} x={12} y={90 + index * 7} width={280 * row.value / max * barProgress(elapsed, index, rows.length)} height={5} fill={series} />
          : <Rect key={index} x={12 + index * gap + gap * 0.15} y={250 - (250 - y(row.value)) * columnProgress(elapsed, index, rows.length)} width={gap * 0.7} height={(250 - y(row.value)) * columnProgress(elapsed, index, rows.length)} fill={series} />)}
        {form !== 'table' ? <><Line x1={12} x2={292} y1={254} y2={254} stroke={theme.foreground} /><SvgText x={12} y={278} fill={theme.foreground} fontSize={13}>{rows[0] ? drawnName(shown(rows[0].label), 13) : t('No recorded figures')}</SvgText><SvgText x={292} y={298} textAnchor="end" fill={theme.foreground} fontSize={13}>{rows.length ? drawnName(shown(rows.at(-1)!.label), 13) : ''}</SvgText></> : null}
        {inspect && elapsed === null && (form === 'table' || form === 'meter'
          ? <Circle cx={6} cy={form === 'table' ? 95 + point * 22 : 92.5 + point * 7} r={3} fill={theme.foreground} />
          : form === 'stack'
            ? <Circle cx={12 + stackScale * (rows.slice(0, point).reduce((sum, row) => sum + row.value, 0) + rows[point]!.value / 2)}
                cy={221} r={5} fill={theme.foreground} />
            : <Circle cx={points[point]!.x} cy={points[point]!.y} r={6} fill={theme.card} stroke={theme.foreground} strokeWidth={3} />)}
        {resultLines.map((line, index) => <SvgText key={index} x={12} y={resultLines.length === 1 ? 325 : 313 + index * 16} fill={theme.foreground} fontSize={13}>{line.trimEnd()}</SvgText>)}
        <SvgText x={12} y={348} fill={theme.mutedForeground} fontSize={12}>{offset
          ? t('Chart shows {first}–{last} of {count} categories.', { first: offset + 1, last: offset + rows.length, count: all.length })
          : all.length > rows.length ? t('Chart shows the first {shown} of {count} categories.', { shown: rows.length, count: all.length }) : picture ? t('Recorded chart picture · values as drawn') : t('Values are also listed in the table.')}</SvgText>
        {captionLines.map((line, index) => <SvgText key={index} x={12} y={CAPTION_TOP + index * CAPTION_STEP} fill={theme.mutedForeground} fontSize={12}>{line}</SvgText>)}
      </Svg>
      {/* Touch only: keyboards use Previous and Next, so the layer is no Tab stop. */}
      {inspect && <Pressable accessible={false} focusable={false} style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' }}
        onLayout={({ nativeEvent }) => { width.current = nativeEvent.layout.width; }}
        onPress={({ nativeEvent }) => {
          if (!width.current) return;
          const scale = SAVED_CHART_WIDTH / width.current;
          const hit = savedChartPoint(form, rows, nativeEvent.locationX * scale, nativeEvent.locationY * scale + top);
          if (hit !== null) select(offset + hit);
        }} />}
    </View>
    {inspect && <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm }}>
      {step(-1)}
      <FittedText style={{ color: theme.foreground, textAlign: 'center', flex: 1, ...typeface.controlStrong }}>{readout(index, context?.label)}</FittedText>
      {step(1)}
    </View>}
    {/* The words in the drawing keep the drawing's size. The month and the value stand below in text that grows; so does the total. */}
    {framed && textScale > 1.3 ? <Body fitWords muted>{resultLabel}</Body> : null}
    {link && figures.monthly ? <LinkedSummary text={context?.summary} />
      : context?.summary ? <Body fitWords>{context.summary}</Body> : null}
    {leftOut ? <Body fitWords muted>{leftOut}</Body> : null}
    {!picture && figures.monthly && all[index] ? monthDetail?.(all[index]) : null}
    {!picture && all.map((row, at) => {
      const cells = <>
        <FittedText style={{ color: theme.foreground, flex: 1 }}>{shown(row.label)}</FittedText>
        <Text style={{ color: theme.foreground, ...typeface.controlStrong }}>{row.value}</Text>
      </>;
      const style: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xs };
      // Android tells TalkBack about a newly selected row and each text in it, so
      // one press of Next was read four times. There the label says it instead.
      const chosen = index === at, says = readout(at);
      return inspect ? <PressableScale key={at} accessibilityRole="button" accessibilityState={Platform.OS === 'android' ? undefined : { selected: chosen }}
        accessibilityLabel={chosen && Platform.OS === 'android' ? t('Selected: {name}', { name: says }) : says} onPress={() => select(at)} resting={elevation.level0} pressedFill={theme.secondary}
        style={{ ...style, minHeight: minimumTouchTarget, paddingHorizontal: spacing.sm, borderRadius: radii.sm,
          backgroundColor: index === at ? theme.secondary : theme.card }}>{cells}</PressableScale>
        : <View key={at} style={style} accessible accessibilityLabel={`${shown(row.label)}: ${row.value}`}>{cells}</View>;
    })}
  </View>;
});

// Keep the tallest summary visited on this chart, including when large
// text wraps onto a third line. Smaller summaries must not pull cards up.
function LinkedSummary({ text }: { text?: string | null }) {
  const [height, setHeight] = useState<number>(minimumTouchTarget);
  return <View style={{ minHeight: height }} onLayout={({ nativeEvent }) => {
    const measured = nativeEvent.layout.height;
    if (measured > height) setHeight(measured);
  }}>
    {text ? <Body fitWords>{text}</Body> : null}
  </View>;
}

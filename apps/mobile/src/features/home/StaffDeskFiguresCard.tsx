// #14120: the Coordinator, Advisor and Admin staff Home's period figures and
// trends, from the same period reads as the website desks (record #13252). The figures
// replace the
// desk's number tiles, each with its change line; 2B the trends as the Pulse
// columns, one figure at a time, with a table one tap away; 3A the Week, Month,
// Year switch on the card, month first; 4B a Coordinator figure opens the
// screen it counts, and Resolution rate opens a small sheet saying how it was
// worked out. A withheld value reads Hidden with its reason, a period the
// records cannot prove reads History unavailable, and a failed read says so
// with Try again: never 0, a bare dash or a stale number. The President desk
// screen draws its period read with this card too (#14680); that screen is the
// desk its figures belong to, so they open nothing.
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import { BottomSheet } from '../../components/BottomSheet';
import { Text } from '../../components/Text';
import { Body, Card, Heading } from '../../components/ui';
import { HomeAccountButton as Button } from '../HomeAccountButton';
import { arrivalLength, columnProgress } from '../../lib/chartArrival';
import { LIVE_STAFF_ROLE_LABELS } from '../../lib/hatFunctions';
import type { NativeUiKey, NativeUiText } from '../../lib/nativeUiCopy';
import {
  DESK_UNITS, deskFigureChange, deskFigureLabels, deskPeriodName, deskResolutionBasis, deskRestrictedNote, deskTrendsScope, deskZoneName,
  type DeskFigure, type DeskPoint, type DeskTrends, type DeskUnit, type TrendRole,
} from '../../lib/staffDeskTrends';
import { useTextScale } from '../../lib/textScale';
import { useChartArrival } from '../../lib/useChartArrival';
import { useNativeUi } from '../../lib/useNativeUi';
import { haptics } from '../../services/haptics';
import { useTheme } from '../../theme/ThemeProvider';
import { pulseScaleTop } from '../../lib/pulseCatalog';
import { pulsePalette } from '../../theme/pulsePalette';
import { statusTonePair } from '../../theme/statusRamp';
import { minimumTouchTarget, radii, spacing } from '../../theme/tokens';
import { typeface } from '../../theme/typeface';
import type { StaffDeskTrendsState } from './useStaffDeskTrends';

const VIEWS: ReadonlyArray<'chart' | 'table'> = ['chart', 'table'];
const UNIT_WORDS: Record<DeskUnit, NativeUiKey> = { week: 'Week', month: 'Month', year: 'Year' };
const LAST_PERIOD: Record<DeskUnit, NativeUiKey> = { week: 'last week', month: 'last month', year: 'last year' };
const BASIS: Record<DeskUnit, NativeUiKey> = {
  week: 'This week: {resolved} resolved out of {total}, the issues resolved this week plus those still open at its end',
  month: 'This month: {resolved} resolved out of {total}, the issues resolved this month plus those still open at its end',
  year: 'This year: {resolved} resolved out of {total}, the issues resolved this year plus those still open at its end',
};

function formatValue(value: number, unit: 'count' | 'percent', locale: string): string {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
  return unit === 'percent' ? `${number}%` : number;
}

// Record #13913 and ledger 1622 (standards: hidden desk counts): a held-back
// value reads the website desk's own word, Spanish "Oculto" as its reason says
// (the phone catalogue's general "Hidden" reads "Oculto" too since ledger 1696).
// The scoped native key keeps that wording without bringing in the web catalogue.

/** The figure's value as shown: its number, or Hidden / History unavailable. */
function valueWords(point: { value: number | null; reason?: string }, unit: 'count' | 'percent', t: NativeUiText, locale: string): string {
  if (typeof point.value === 'number') return formatValue(point.value, unit, locale);
  return point.reason === 'history_unavailable' ? t('History unavailable') : t('staffDesk.hidden');
}

/** The tile's change line, naming the period it compares with. */
export function changeWords(figure: DeskFigure, unit: DeskUnit, t: NativeUiText, locale: string): string {
  const change = deskFigureChange(figure);
  if (change.kind === 'hidden') return t(figure.reason === 'history_unavailable' ? 'The records do not go back to this period.' : 'Hidden to protect a small group.');
  if (change.kind === 'first') return t('No earlier period to compare');
  if (change.kind === 'previousHidden') return t('The earlier period is hidden, so there is no change to show');
  if (change.kind === 'previousUnavailable') return t('The earlier period is not on record, so there is no change to show');
  const period = t(LAST_PERIOD[unit]);
  if (change.kind === 'same') return t('No change since {period}', { period });
  const amount = figure.unit === 'percent'
    ? (change.change === 1 ? t('1 point') : t('{count} points', { count: formatValue(change.change, 'count', locale) }))
    : formatValue(change.change, 'count', locale);
  return t(change.kind === 'up' ? 'Up {change} since {period}' : 'Down {change} since {period}', { change: amount, period });
}

/**
 * Two figures to a row, and one to a row once the reader's text is large
 * enough that two would break a word in half ("Hidde-n" at the largest
 * sizes on both phones).
 */
export function deskTileWidth(fontScale: number): '48%' | '100%' {
  return fontScale >= 1.5 ? '100%' : '48%';
}

/** Where a desk figure opens: the screen it counts; null for the Coordinator's Resolution rate sheet. */
export function deskFigureDestination(role: TrendRole, key: string): { href: string; name: NativeUiKey | null } | null {
  if (role === 'coordinator' && key === 'resolutionRate') return null;
  if (role === 'admin' && key === 'roleGrants') return { href: '/feature/chapter-memberships', name: 'Campaign memberships' };
  return { href: `/feature/${role}`, name: null };
}

export function StaffDeskFiguresCard({ role, state, onlyChapter, onOpen }: {
  role: TrendRole;
  state: StaffDeskTrendsState;
  /** #15813: for an Advisor of the whole local, the one chapter these figures count. */
  onlyChapter?: string | null;
  /** The Component Kit names the destination instead of going there (#13242). */
  onOpen?: (href: string) => void;
}) {
  const router = useRouter();
  const theme = useTheme();
  const { t, locale, catalogLabel } = useNativeUi();
  const [rateOpen, setRateOpen] = useState(false);
  const fontScale = useTextScale();
  const width = deskTileWidth(fontScale);
  const { unit, setUnit, status, trends, retry } = state;
  const scope = deskTrendsScope(role);
  const restrictedNote = status === 'ready' ? deskRestrictedNote(role, trends?.restrictedOpen) : null;
  const roleName = catalogLabel(LIVE_STAFF_ROLE_LABELS[role]);
  const figures: DeskFigure[] = status === 'ready' && trends ? trends.figures
    : deskFigureLabels(role).map((label) => ({ key: label, label, unit: 'count', value: null, history: [] }));
  const open = (figure: DeskFigure) => {
    void haptics.select();
    const destination = deskFigureDestination(role, figure.key);
    if (!destination) setRateOpen(true);
    else if (onOpen) onOpen(destination.href);
    else router.push(destination.href as never);
  };
  // #15873: a Grievance coordinator can open the cases behind a hidden count, so
  // the summary says which rule hides it. It never says how small the count is.
  const hiddenRule = role === 'coordinator' && status === 'ready'
    && figures.some((figure) => figure.value === null && figure.reason !== 'history_unavailable');
  const rate = deskResolutionBasis(trends);
  // A rate the records cannot prove for this period reads History unavailable, not Hidden.
  const rateUnavailable = (trends?.figures ?? []).some((figure) => ['resolutionRate', 'resolved', 'openCases'].includes(figure.key)
    && figure.reason === 'history_unavailable');
  const rateWords = rate
    ? t(BASIS[unit], { resolved: formatValue(rate.resolved, 'count', locale), total: formatValue(rate.total, 'count', locale) })
    : rateUnavailable ? `${t('History unavailable')}. ${t('The records do not go back to this period.')}` : t('Hidden to protect a small group.');
  // #16328: show figures only under the chapter get_advisor_desk_trends counted,
  // and say other chapters are not counted only in a local with more than one.
  // While the answer is still out, name no chapter and add no exclusion sentence.
  const scopeText = (() => {
    if (!scope) return null;
    if (role !== 'advisor') return t(scope);
    if (status === 'ready' && trends) {
      const named = trends.chapterName ?? null;
      if (named) {
        return onlyChapter && trends.hasOtherChapters === true
          ? t('Workers and issues you can see in {chapter}. The other campaigns of your organization are not counted.', { chapter: named })
          : t('Workers and issues you can see in {chapter}.', { chapter: named });
      }
      return t(scope);
    }
    return t(scope);
  })();
  return (
    <>
      <View style={[styles.region, { backgroundColor: theme.muted }]} accessibilityLabel={t('{role} desk summary', { role: roleName })}>
        {scopeText ? <Body muted style={styles.full}>{scopeText}</Body> : null}
        {/* The switch on the card, above the figures; it changes the figures and the trends. */}
        <View accessibilityRole="radiogroup" accessibilityLabel={t('Show by')} style={[styles.choices, styles.full]}>
          {DESK_UNITS.map((option) => <Button key={option} label={t(UNIT_WORDS[option])} variant="quiet" selected={unit === option}
            onPress={() => { if (option !== unit) setUnit(option); }} />)}
        </View>
        <View accessibilityLabel={t('Desk figures')} style={styles.tiles}>
          {figures.map((figure) => <FigureTile key={figure.key} figure={figure} status={status} unit={unit} width={width}
            hint={status === 'ready' && role !== 'vp' ? hintFor(role, figure, t, roleName) : undefined} onPress={role === 'vp' ? undefined : () => open(figure)} />)}
        </View>
        {restrictedNote && trends ? <Body muted style={styles.full} testID="desk-restricted-count">{t(restrictedNote, { count: formatValue(trends.restrictedOpen ?? 0, 'count', locale) })}</Body> : null}
        {hiddenRule ? <Body muted style={styles.full} testID="desk-hidden-rule">{t('Why figures are hidden: one privacy rule for every desk hides a small number, or a small change in it. It covers only these figures. You can still open each issue from your desk.')}</Body> : null}
        {status === 'failed' ? <View style={[styles.full, styles.failed]}>
          <Body accessibilityRole="alert">{t('The desk figures could not be loaded.')}</Body>
          <Button label={t('Try again')} variant="secondary" onPress={retry} />
        </View> : null}
      </View>
      {status === 'ready' && trends ? <TrendsCard trends={trends} /> : null}
      {role === 'coordinator' ? <BottomSheet open={rateOpen} title={t('Resolution rate')} onClose={() => setRateOpen(false)}>
        <Body>{rateWords}</Body>
        <Body muted>{t('The rate for the period chosen above: issues resolved in it, out of those plus the issues still open at its end.')}</Body>
      </BottomSheet> : null}
    </>
  );
}

function hintFor(role: TrendRole, figure: DeskFigure, t: NativeUiText, roleName: string): string {
  const destination = deskFigureDestination(role, figure.key);
  if (!destination) return t('Shows how the rate was worked out.');
  return destination.name ? t('Opens {name}.', { name: t(destination.name) }) : t('Opens the {role} desk.', { role: roleName });
}

function FigureTile({ figure, status, unit, width, hint, onPress }: { figure: DeskFigure; status: StaffDeskTrendsState['status']; unit: DeskUnit; width: '48%' | '100%'; hint?: string; onPress?: () => void }) {
  const theme = useTheme();
  const { t, locale } = useNativeUi();
  const label = t(figure.label);
  if (status !== 'ready') {
    // Still loading: an ellipsis; a failed read: a dash beside the failure line and Try again.
    const loading = status === 'loading';
    return <View accessible accessibilityLabel={t(loading ? '{label}, loading' : '{label}, unavailable', { label })} style={[styles.tile, { width }]}>
      <Text style={[styles.value, { color: theme.foreground }]}>{loading ? '…' : '—'}</Text>
      <Text style={[styles.label, { color: theme.mutedForeground }]}>{label}</Text>
    </View>;
  }
  const value = valueWords(figure, figure.unit, t, locale);
  const words = changeWords(figure, unit, t, locale);
  const change = deskFigureChange(figure);
  const tone = change.kind === 'up' || change.kind === 'down'
    ? (change.tone === 'good' ? 'ok' : change.tone === 'bad' ? 'danger' : 'neutral')
    : change.kind === 'hidden' ? 'due' : 'neutral';
  const pair = statusTonePair(theme, tone);
  const arrow = change.kind === 'up' ? '▲ ' : change.kind === 'down' ? '▼ ' : '';
  const missing = typeof figure.value !== 'number';
  const spoken = `${label}: ${value}. ${words}`;
  const face = <>
    <Text style={[missing ? styles.missing : styles.value, { color: theme.foreground }]}>{value}</Text>
    <Text style={[styles.label, { color: theme.mutedForeground }]}>{label}</Text>
    <View style={[styles.change, { backgroundColor: pair.surface }]}>
      <Text style={[styles.changeText, { color: pair.ink }]}>{arrow}{words}</Text>
    </View>
  </>;
  if (!onPress) return <View accessible accessibilityLabel={spoken} style={[styles.tile, { width }]}>{face}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={spoken} accessibilityHint={hint}
      onPress={onPress} style={({ pressed }) => [styles.tile, { width, opacity: pressed ? 0.6 : 1 }]}>
      {face}
    </Pressable>
  );
}

/** One figure at a time as the Pulse columns, with the same values as a table one tap away. */
function TrendsCard({ trends }: { trends: DeskTrends }) {
  const { t, language, locale } = useNativeUi();
  const [chosen, setChosen] = useState<string | null>(null);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const figure = trends.figures.find((item) => item.key === chosen) ?? trends.figures[0];
  if (!figure) return null;
  const names = figure.history.map((point) => deskPeriodName(point.start, trends.unit, language));
  const label = t(figure.label);
  const numbers = figure.history.filter((point) => typeof point.value === 'number');
  const anyHidden = figure.history.some((point) => point.value === null && point.reason !== 'history_unavailable');
  const anyUnavailable = figure.history.some((point) => point.reason === 'history_unavailable');
  const zone = deskZoneName(trends.timeZone);
  return (
    <Card>
      <Heading level={2}>{t('Trends')}</Heading>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('Figure to show')} style={styles.choices}>
        {trends.figures.map((item) => <Button fitWords keepPill key={item.key} label={t(item.label)} variant="quiet" selected={item.key === figure.key}
          onPress={() => setChosen(item.key)} />)}
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('Show as')} style={styles.choices}>
        {VIEWS.map((option) => <Button key={option} label={t(option === 'chart' ? 'Chart' : 'Table')} variant="quiet"
          selected={view === option} onPress={() => setView(option)} />)}
      </View>
      {!names.length ? <Body muted>{t('Nothing to show yet.')}</Body>
        : !numbers.length && !anyHidden ? <Body muted>{t('History unavailable: the records do not go back to these periods.')}</Body>
          : !numbers.length ? <Body muted>{t('Hidden to protect a small group.')}</Body>
            : view === 'chart' ? <>
              <DeskColumns key={`${figure.key}:${trends.unit}`} points={figure.history} names={names} unit={figure.unit} label={label} />
              <Body muted>{t('{series} over {count} periods, from {first} to {last}.', { series: label, count: names.length, first: names[0]!, last: names.at(-1)! })}</Body>
            </> : <View accessibilityLabel={label} style={styles.table}>
              {figure.history.map((point, index) => <View key={point.start} accessible style={styles.tableRow}
                accessibilityLabel={`${names[index]!}: ${valueWords(point, figure.unit, t, locale)}`}>
                <Body>{names[index]}</Body>
                <Body style={styles.tableValue}>{valueWords(point, figure.unit, t, locale)}</Body>
              </View>)}
            </View>}
      {anyHidden && numbers.length ? <Body muted>{t('Some figures are hidden to protect a small group.')}</Body> : null}
      {anyUnavailable && numbers.length ? <Body muted>{t('Some periods are not on record and read History unavailable.')}</Body> : null}
      {zone ? <Body muted>{t('Times in {zone}', { zone })}</Body> : null}
    </Card>
  );
}

const PLOT = 320;
const HEIGHT = 150;
const TOP = 22;
const BASE = HEIGHT - 22;
const AXIS_LABELS = 6;

/** One column, rounded at the top only, standing on the baseline (the Pulse card's columns). */
function columnPath(x: number, base: number, width: number, height: number): string {
  if (height <= 0) return '';
  const r = Math.min(4, width / 2, height);
  return `M${x},${base} v${-(height - r)} a${r},${r} 0 0 1 ${r},${-r} h${width - 2 * r} a${r},${r} 0 0 1 ${r},${r} v${height - r} z`;
}

/**
 * The Pulse card's run of periods (2.11; record #12818): columns in the first
 * series colour with the newest in ink and its value above it, every number
 * in ink, at most six period names under them. A withheld or unrecorded
 * period keeps its slot as a dashed outline, never a zero.
 */
function DeskColumns({ points, names, unit, label }: { points: readonly DeskPoint[]; names: readonly string[]; unit: 'count' | 'percent'; label: string }) {
  const theme = useTheme();
  const { t, locale } = useNativeUi();
  const { ref, elapsed } = useChartArrival(`desk-trends:${label}:${names.join(',')}`, arrivalLength({ columns: points.length }));
  const series = pulsePalette(theme).series[0];
  const peak = Math.max(1, ...points.map((point) => point.value ?? 0));
  const max = unit === 'percent' ? Math.max(100, peak) : pulseScaleTop([peak]);
  const gap = PLOT / Math.max(1, points.length);
  const bar = Math.min(22, gap * 0.56);
  const last = points.length - 1;
  const every = Math.max(1, Math.ceil(points.length / AXIS_LABELS));
  const spoken = points.map((point, index) => `${names[index]!}: ${valueWords(point, unit, t, locale)}`).join('. ');
  const newest = points[last];
  return <View ref={ref} accessible accessibilityRole="image" accessibilityLabel={`${label}. ${spoken}`} style={{ width: '100%', aspectRatio: PLOT / HEIGHT }}>
    <Svg viewBox={`0 0 ${PLOT} ${HEIGHT}`} width="100%" height="100%" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Line x1={0} x2={PLOT} y1={BASE} y2={BASE} stroke={theme.border} strokeWidth={1} />
      {points.map((point, index) => {
        const x = index * gap + (gap - bar) / 2;
        if (typeof point.value !== 'number') return <Rect key={point.start} x={x} y={TOP} width={bar} height={BASE - TOP} fill="none" stroke={theme.mutedForeground} strokeWidth={1.5} strokeDasharray="4 3" />;
        const height = (BASE - TOP) * point.value / max * columnProgress(elapsed, index, points.length);
        return <Path key={point.start} d={columnPath(x, BASE, bar, height)} fill={index === last ? theme.foreground : series} />;
      })}
      {newest && typeof newest.value === 'number' ? <SvgText x={last * gap + gap / 2} y={BASE - (BASE - TOP) * newest.value / max * columnProgress(elapsed, last, points.length) - 6}
        fontSize={11} fontWeight="600" fill={theme.foreground} textAnchor="middle">{formatValue(newest.value, unit, locale)}</SvgText> : null}
      {names.map((name, index) => ((last - index) % every === 0
        ? <SvgText key={`axis-${index}`} x={index * gap + gap / 2} y={HEIGHT - 6} fontSize={10} fill={theme.mutedForeground} textAnchor="middle">{name}</SvgText>
        : null))}
    </Svg>
  </View>;
}

const styles = StyleSheet.create({
  region: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', rowGap: spacing.md, borderRadius: radii.md, paddingVertical: spacing.md, paddingHorizontal: spacing.sm },
  full: { width: '100%', paddingHorizontal: spacing.sm },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tiles: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.md },
  tile: { flexGrow: 1, minWidth: 140, minHeight: minimumTouchTarget, paddingHorizontal: spacing.sm, gap: 2 },
  value: { fontSize: 20, lineHeight: 24, ...typeface.controlStrong },
  missing: { fontSize: 16, lineHeight: 22, ...typeface.controlStrong },
  label: { fontSize: 13, lineHeight: 16, ...typeface.control },
  change: { alignSelf: 'flex-start', borderRadius: radii.sm, paddingHorizontal: spacing.xs, paddingVertical: 2, marginTop: 2 },
  changeText: { fontSize: 12, lineHeight: 16, ...typeface.control },
  failed: { gap: spacing.sm },
  table: { gap: spacing.xs },
  tableRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, minHeight: 32, alignItems: 'center' },
  tableValue: { flexShrink: 1, textAlign: 'right' },
});

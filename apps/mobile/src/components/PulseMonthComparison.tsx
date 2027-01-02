import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { pulseRowLabel, pulseRowsReleased } from '../../../../src/features/pulse/pulseCharts.js';
import { monthsCovered } from '../../../../src/features/pulse/pulseMonths.js';
import { chartMonths, monthsLeftOutText, type ChartMonths } from '../lib/chartMonths';
import { withReadDeadline } from '../lib/readDeadline';
import { MEASURE_LABELS, type ChartFigures, type ChartMeasure, type ChartSpec } from '../lib/savedPulseCharts';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { previewChart, type chartOptions, type ChartRpc } from '../services/savedPulseCharts';
import { useTheme } from '../theme/ThemeProvider';
import { chartPalette } from '../theme/chartPalette';
import { radii, spacing } from '../theme/tokens';
import { savedChartSourceText } from './SavedChartGraphic';
import { Body, Button, ButtonRow, Heading } from './ui';

type Source = {
  title: string; spec: ChartSpec; figures: ChartFigures;
  client: ChartRpc; hat: string; options: Awaited<ReturnType<typeof chartOptions>> | null;
};
type Other = Exclude<ChartMeasure, 'my_actions'>;

// Check the entire read before removing the in-progress month or slicing
// a range. A suppressed bucket must not make an incomplete period look whole.
function comparable(figures: ChartFigures): ChartMonths | null {
  return figures.rows.every(row => !row.hidden && Number.isSafeInteger(row.value) && row.value >= 0) ? chartMonths(figures) : null;
}

export function PulseMonthComparison(source: Source) {
  const { t } = useNativeUi();
  const [opened, setOpened] = useState<ChartFigures | null>(null);
  const { spec, title, figures } = source;
  if (spec.breakdown !== 'month') return null;
  const months = comparable(figures);
  if (!months?.certain || months.finished < 2) return null;
  const open = opened === figures;
  const label = open ? t('Hide comparison') : t('Compare months');
  return <>
    <Button fitWords keepPill variant="secondary" label={label} accessibilityLabel={title ? `${label} · ${title}` : label}
      expanded={open} onPress={() => setOpened(open ? null : figures)} />
    {open ? <Range {...source} finished={months.finished} /> : null}
  </>;
}

function measureLabel(id: ChartMeasure, spec: ChartSpec) {
  return id === 'published_actions' && spec.level === 'local' ? 'Local action sign-ups' : MEASURE_LABELS[id];
}

function Range({ finished, ...source }: Source & { finished: number }) {
  const { t, language } = useNativeUi();
  const { spec, figures, options } = source;
  const rows = figures.rows.slice(0, finished);
  const [start, setStart] = useState(rows.length - Math.min(3, Math.floor(rows.length / 2)));
  const [end, setEnd] = useState(rows.length - 1);
  const [picker, setPicker] = useState<'from' | 'through' | 'measure' | null>(null);
  const [choice, choose] = useState<Other | null>(null);
  // When a list opens a screen reader hears the current choice, and when one is
  // picked its button with the new choice. VoiceOver moves there. TalkBack says
  // it and goes on beside the list; it used to go back to the chart's rows.
  const places = useRef(new Map<string, View>()), [focus, setFocus] = useState<string | null>(null);
  const place = (name: string) => (node: View | null) => { if (node) places.current.set(name, node); else places.current.delete(name); };
  useEffect(() => {
    if (!focus) return;
    const node = places.current.get(focus);
    setFocus(null);
    if (node) requestAnimationFrame(() => AccessibilityInfo.sendAccessibilityEvent(node, 'focus'));
  }, [focus]);
  function toggle(name: 'from' | 'through' | 'measure') { setPicker(picker === name ? null : name); setFocus(picker === name ? null : 'choice'); }
  function picked(name: 'from' | 'through' | 'measure') { setPicker(null); setFocus(name); }
  const choices = !options || figures.person || spec.measure === 'my_actions' || spec.caseType
    || !options.measures.includes(spec.measure) || !options.levels.includes(spec.level ?? 'chapter')
    || (spec.unitID && !options.units.some(unit => unit.id === spec.unitID && (spec.level === 'local' || unit.current !== false)))
    ? [] : options.measures.filter((id): id is Other => id !== 'my_actions' && id !== spec.measure);
  const other = choice && choices.includes(choice) ? choice : null;
  const earlier = start - (end - start + 1);
  const month = (i: number): string => pulseRowLabel(rows[i]!.label, language);
  const measure = (id: Other | null) => id ? t(measureLabel(id, spec)) : t('Previous period');
  const from = t('From month'), through = t('Through month'), compare = t('Compare with');
  return <View style={{ gap: spacing.sm }}>
    <Body fitWords muted>{t('Choose complete months in this chart. Comparisons are for this view only.')}</Body>
    <ButtonRow>
      <Button fitWords variant="quiet" label={`${from}: ${month(start)}`} expanded={picker === 'from'}
        focusRef={place('from')} onPress={() => toggle('from')} />
      <Button fitWords variant="quiet" label={`${through}: ${month(end)}`} expanded={picker === 'through'}
        focusRef={place('through')} onPress={() => toggle('through')} />
    </ButtonRow>
    {picker === 'from' || picker === 'through' ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }} accessibilityRole="radiogroup" accessibilityLabel={picker === 'from' ? from : through}>
      {rows.map((row, i) => picker === 'through' && i < start ? null :
        <View key={row.label} style={{ flexGrow: 1, flexBasis: 112 }}><Button variant="quiet" fitWords label={month(i)} accessibilityRole="radio"
          selected={(picker === 'from' ? start : end) === i} focusRef={(picker === 'from' ? start : end) === i ? place('choice') : undefined} onPress={() => {
            if (picker === 'from') { setStart(i); setEnd(Math.max(end, i)); }
            else setEnd(i);
            picked(picker);
          }} /></View>)}
    </View> : null}
    {choices.length ? <Button fitWords keepPill variant="quiet" label={`${compare}: ${measure(other)}`} expanded={picker === 'measure'}
      focusRef={place('measure')} onPress={() => toggle('measure')} /> : null}
    {picker === 'measure' ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }} accessibilityRole="radiogroup" accessibilityLabel={compare}>
      {[null, ...choices].map(id => <View key={id ?? 'previous'} style={{ width: '100%' }}><Button fitWords label={measure(id)} accessibilityRole="radio"
        selected={id === other} focusRef={id === other ? place('choice') : undefined} variant="quiet" onPress={() => { choose(id); picked('measure'); }} /></View>)}
    </View> : null}
    {other ? <SecondMeasure key={other} {...source} chosen={rows.slice(start, end + 1)} other={other} />
      : earlier < 0 ? <Notice text={t('There aren’t enough earlier months. Shorten the range or choose a longer chart period.')} />
        : <Pairs spec={spec} left={rows.slice(start, end + 1)} right={rows.slice(earlier, start)} />}
  </View>;
}

function Notice({ text }: { text: string }) {
  useAlertAnnouncement(text);
  return <Body fitWords>{text}</Body>;
}

// The parent closes on a fresh list/preview and keys this read by measure.
// Only the range changes locally; moving an endpoint must not fetch again.
function SecondMeasure({ spec, figures, client, hat, other, chosen }: Source & { chosen: ChartFigures['rows']; other: Other }) {
  const { t, language } = useNativeUi();
  const [attempt, retry] = useState(0);
  const [answer, setAnswer] = useState<ChartFigures | null>();
  useEffect(() => {
    let active = true;
    void withReadDeadline(previewChart(client, hat, { ...spec, measure: other, form: 'bars' }))
      .then(value => { if (active) setAnswer(value); })
      .catch(() => { if (active) setAnswer(null); });
    return () => { active = false; };
  }, [client, hat, spec, other, attempt]);
  if (answer === undefined) return <Body fitWords>{t('Checking current figures…')}</Body>;
  if (!answer || answer.unavailable) return <>
    <Notice text={t('The comparison couldn’t load. Try again.')} />
    <Button fitWords keepPill label={t('Retry comparison')} variant="secondary" onPress={() => { setAnswer(undefined); retry(attempt + 1); }} />
  </>;
  if (answer.locked || answer.person || answer.withheld || answer.rows.some(row => row.hidden) || !pulseRowsReleased(answer)) {
    return <Notice text={t('This measure is not available for comparison with your current access or privacy limits.')} />;
  }
  // Both charts must cover the same months, or one read is out of date. A month
  // this measure leaves out for now is named with its day.
  const months = comparable(answer);
  const own = comparable(figures);
  if (!months?.certain || !own || monthsCovered(answer.rows, months) !== monthsCovered(figures.rows, own)) {
    return <Notice text={t('The months don’t line up. Refresh the chart to compare the same months.')} />;
  }
  const byMonth = new Map(answer.rows.map(row => [row.label, row]));
  const left = chosen.filter(row => byMonth.has(row.label));
  // A running month is never among the chosen, finished ones: its reason belongs to the whole measure.
  const later = months.missing.filter(({ label, running }) => running || chosen.some(row => row.label === label));
  return <>
    {later.length ? <Notice text={`${t(measureLabel(other, spec))}: ${monthsLeftOutText({ certain: true, missing: later }, language)}`} /> : null}
    {left.length ? <Pairs spec={spec} other={other} left={left} right={left.map(row => byMonth.get(row.label)!)} /> : null}
    <Body fitWords muted>{t(measureLabel(other, spec))} · {savedChartSourceText(answer.countedFrom, language)}</Body>
  </>;
}

function Pairs({ spec, left, right, other }: {
  spec: ChartSpec; left: ChartFigures['rows']; right: ChartFigures['rows']; other?: Other;
}) {
  const { t, language } = useNativeUi();
  const theme = useTheme();
  const colors = chartPalette(theme);
  const aMax = Math.max(1, ...left.map(row => row.value));
  const bMax = Math.max(1, ...right.map(row => row.value));
  const shared = Math.max(aMax, bMax);
  const metric = t(measureLabel(spec.measure, spec));
  function bar(label: string, value: number, maximum: number, color: string) {
    return <View style={{ gap: spacing.xs }}>
      <Body style={{ fontVariant: ['tabular-nums'] }} fitWords>{label}: {value}</Body>
      <View style={{ height: spacing.sm, borderRadius: radii.sm, backgroundColor: theme.secondary }}>
        <View style={{ flex: 1, width: `${100 * value / maximum}%`, borderRadius: radii.sm, backgroundColor: color }} />
      </View>
    </View>;
  }
  return <>
    <Body fitWords muted>{other ? t('Each measure has its own scale. Compare the numbers, not the bar lengths.')
      : t('Both periods use the same scale.')}</Body>
    {left.map((row, i) => {
      const prior = right[i]!;
      const month: string = pulseRowLabel(row.label, language);
      const previous: string = pulseRowLabel(prior.label, language);
      const diff = row.value - prior.value;
      const change = diff > 0 ? '+' + diff : String(diff);
      const summary = other ? `${month} · ${metric}: ${row.value} · ${t(measureLabel(other, spec))}: ${prior.value}`
        : t('{label}: {value} ({change} vs. {previous}: {before})', { label: month, value: row.value, change, previous, before: prior.value });
      return <View key={row.label} accessible accessibilityLabel={summary}
        style={{ gap: spacing.sm, padding: spacing.md, borderRadius: radii.md, backgroundColor: theme.tile }}>
        <Heading fitWords level={3}>{other ? month : `${metric} · ${change}`}</Heading>
        {bar(other ? metric : month, row.value, other ? aMax : shared, colors[0])}
        {bar(other ? t(measureLabel(other, spec)) : previous, prior.value, other ? bMax : shared, other ? colors[1] : colors[0])}
      </View>;
    })}
  </>;
}

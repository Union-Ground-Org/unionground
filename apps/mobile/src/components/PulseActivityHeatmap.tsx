import { StyleSheet, View } from 'react-native';
import Svg, { Rect, Text as SvgText } from 'react-native-svg';
import { arrivalLength, columnProgress } from '../lib/chartArrival';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { mobileRegionalFormatter, mobileRegionalLocale, type OrganizationRegionalFormats } from '../lib/organizationRegionalFormats';
import { pulseActivityWords, type PulseActivityWeek } from '../lib/pulseWeeklyActivity';
import { useChartArrival } from '../lib/useChartArrival';
import { pulsePalette } from '../theme/pulsePalette';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { Body, Heading } from './ui';

const WIDTH = 320;
const HEIGHT = 130;
const LEFT = 38;
const HOUR_WIDTH = (WIDTH - LEFT) / 24;
const HOUR_MARKS: readonly number[] = [0, 6, 12, 18];
const ROW_HEIGHT = 15;
const TOP = 19;

type Props = { week: PulseActivityWeek; language: NativeLanguage; formats?: OrganizationRegionalFormats | null; showTable?: boolean };

/** Seven chapter-local days by 24 clock-hour buckets. The input is already released by the server. */
export function PulseActivityHeatmap({ week, language, formats, showTable = false }: Props) {
  const theme = useTheme();
  const palette = pulsePalette(theme);
  const spanish = language === 'es';
  const locale = mobileRegionalLocale(language, formats);
  const number = new Intl.NumberFormat(locale);
  const { ref, elapsed } = useChartArrival(showTable ? null : 'pulse-card:ready:weekly-activity', arrivalLength({ columns: week.days.length }));
  // These dates/hours label buckets, so formatting them must not shift them.
  const day = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  const longDay = new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const hour = mobileRegionalFormatter(locale, { hour: 'numeric', timeZone: 'UTC', hour12: true }, formats); // zone-labelled: the chart names these buckets as chapter clock hours.
  const hourLabel = (n: number) => hour.format(new Date(Date.UTC(2000, 0, 1, n)));
  const dayAnchor = (date: string) => new Date(`${date}T00:00:00Z`);
  const { total, busiest } = pulseActivityWords(week, language, formats);
  const others = week.people ? (spanish ? 'Las demás horas: nadie.' : 'Other hours: no one.') : spanish ? 'Las demás horas: 0 interacciones.' : 'Other hours: 0 interactions.';
  const none = week.people ? (spanish ? 'Nadie estuvo activo.' : 'No one was active.') : spanish ? 'Sin interacciones.' : 'No interactions.';
  const stronger = week.people ? (spanish ? 'más personas' : 'more people') : spanish ? 'más interacciones' : 'more interactions';
  const title = spanish ? 'Actividad semanal por hora' : 'Weekly activity by hour';

  if (showTable) return <View style={styles.content}>
    <Body>{total}</Body>
    {week.days.map(({ date, hours }) => <View key={date}>
      <Heading level={3}>{longDay.format(dayAnchor(date))}</Heading>
      {hours.some((count) => count > 0) ? <>
        {hours.map((count, index) => count ? <Body key={index}>{hourLabel(index)}: {number.format(count)}</Body> : null)}
        {hours.includes(0) ? <Body muted>{others}</Body> : null}
      </> : <Body muted>{none}</Body>}
    </View>)}
  </View>;

  return <View style={styles.content}>
    <Body>{total}</Body>
    <View ref={ref} accessible accessibilityRole="image" accessibilityLabel={`${title}. ${total}. ${busiest}`} style={styles.plot}>
      <Svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width="100%" height="100%" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {HOUR_MARKS.map((n) => <SvgText key={n} x={LEFT + n * HOUR_WIDTH} y={12} fontSize={9} fill={theme.mutedForeground}>{hourLabel(n)}</SvgText>)}
        {week.days.map(({ date, hours }, dayIndex) => {
          const y = TOP + dayIndex * ROW_HEIGHT;
          return <DayStrip key={date} dayLabel={day.format(dayAnchor(date))} y={y} hours={hours}
            progress={columnProgress(elapsed, dayIndex, week.days.length)} peak={week.peak} emptyColor={theme.muted} activeColor={palette.series[0]} labelColor={theme.mutedForeground} />;
        })}
      </Svg>
    </View>
    <Body muted>{busiest}</Body>
    <Body muted>{spanish ? `Las horas siguen el reloj de la campaña. El color más intenso indica ${stronger}.` : `Hours follow the campaign clock. Stronger color means ${stronger}.`}</Body>
  </View>;
}

function DayStrip({ dayLabel, y, hours, progress, peak, emptyColor, activeColor, labelColor }: {
  dayLabel: string; y: number; hours: readonly number[]; progress: number; peak: number; emptyColor: string; activeColor: string; labelColor: string;
}) {
  return <>
    <SvgText x={0} y={y + 9} fontSize={9} fill={labelColor}>{dayLabel}</SvgText>
    {hours.map((count, index) => <Rect key={index} x={LEFT + index * HOUR_WIDTH} y={y} width={HOUR_WIDTH - 2} height={ROW_HEIGHT - 2} rx={2}
      fill={count ? activeColor : emptyColor} fillOpacity={count ? 0.25 + 0.75 * count / Math.max(peak, 1) : 1}
      stroke={count ? activeColor : undefined} strokeWidth={1} opacity={count ? progress : 1} />)}
  </>;
}

const styles = StyleSheet.create({
  content: { gap: spacing.xs },
  plot: { width: '100%', aspectRatio: WIDTH / HEIGHT },
});

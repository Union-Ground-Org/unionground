import { nativeUiText, type NativeLanguage } from './nativeUiCopy';
import { mobileScreenFormatter } from './organizationRegionalFormats';
import { pulseCount, pulseObject, pulseRows, pulseText, type PulseCard } from './pulseCatalog';

// #6694: weekly trends come from stored server snapshots (get_pulse_history).
// The direction is the server's comparison of the last two shown weeks;
// this module only labels it and never derives a trend from figures. Only
// meeting check-ins are stored (#6741 ruling): action sign-ups have published
// lifetime totals a weekly series could be subtracted from.
const MEASURES = {
  meeting_checkins: { title: 'Meeting check-ins by week', localTitle: 'Meeting check-ins by week · whole organization', category: 'meetings', countedFrom: 'recorded check-ins at non-cancelled meetings that started that week, stored once per completed {zone} week.', notCounted: 'RSVPs, unrecorded attendance and cancelled meetings are excluded. Check-ins recorded after the week was stored are not added later.' },
} as const;
type Measure = keyof typeof MEASURES;
const DIRECTION = { up: 'Up from the week before.', down: 'Down from the week before.', flat: 'Unchanged from the week before.' } as const;
const HISTORY_ZONE = { abbreviation: 'ET', name: { en: 'Eastern', es: 'hora del Este' } }; // fixed-zone: the server stores completed weeks using this reporting zone.
export const PULSE_HISTORY_STEP = 12;
export const PULSE_HISTORY_LIMIT = 53;

export function weekLabel(week: string, locale = 'en-US'): string {
  return mobileScreenFormatter(locale, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${week}T00:00:00Z`));
}
/** The week's start as the axis writes it under its column ("9/14"; "14/9" in Spanish). */
function weekAxis(week: string, locale: string): string {
  return mobileScreenFormatter(locale, { timeZone: 'UTC', month: 'numeric', day: 'numeric' }).format(new Date(`${week}T00:00:00Z`));
}
/** At most this many dates under the columns, so they never run together. */
const AXIS_DATES = 6;
const isWeek = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`));

export function pulseHistoryWindow(value: unknown) {
  const cards = pulseHistoryCards(value);
  const history = pulseObject(value);
  // The deployed twelve-week response reports the first stored week even
  // before the expanded RPC is installed. Its figures remain usable.
  const firstShown = Array.isArray(history.weeks) ? pulseText(history.weeks[0]) : '';
  const since = pulseText(history.since);
  const canLoadOlder = cards.length > 0 && (typeof history.canLoadOlder === 'boolean'
    ? history.canLoadOlder : isWeek(since) && isWeek(firstShown) && since < firstShown);
  return { cards, canLoadOlder };
}

const historyCopy = Symbol('historyCopy');
type HistoryCard = PulseCard & { [historyCopy]: (language: NativeLanguage) => PulseCard };

export function localizePulseHistoryCard(card: PulseCard, language: NativeLanguage): PulseCard {
  return historyCopy in card ? (card as HistoryCard)[historyCopy](language) : card;
}

export function pulseHistoryCards(value: unknown): HistoryCard[] {
  const root = pulseObject(value);
  if (root.locked === true) return [];
  const floor = pulseCount(root.privacyFloor);
  const since = pulseText(root.since);
  if (root.locked !== false || floor === null || floor < 10 || !Array.isArray(root.series)) throw new Error('Weekly history could not be verified.');
  const privacyFloor = floor;
  const complete = root.complete === true;
  const startWeek = isWeek(since) ? since : null;
  return pulseRows(root.series).flatMap((series, index): HistoryCard[] => {
    const measure = pulseText(series.measure) as Measure;
    const level = pulseText(series.level);
    if (!Object.hasOwn(MEASURES, measure) || (level !== 'chapter' && level !== 'local')) return [];
    const copy = MEASURES[measure];
    const points = pulseRows(series.points).filter((point) => isWeek(pulseText(point.week)));
    // Record 12818 (ios-coordinator-205): a withheld week keeps its place as a
    // Hidden column (standards 2.11), so "Last twelve weeks" shows twelve.
    const weeks: { week: string; value: number; hidden?: true }[] = [];
    let withheld = 0, pending = 0;
    for (const point of points) {
      const count = pulseCount(point.value);
      if (point.withheld === true) { withheld += 1; weeks.push({ week: pulseText(point.week), value: 0, hidden: true }); }
      else if (point.pending === true) pending += 1;
      else if (point.recorded === true && count !== null) weeks.push({ week: pulseText(point.week), value: count });
    }
    const recorded = weeks.some((week) => !week.hidden);
    const direction = pulseText(series.direction);
    const hasPoints = points.length > 0;
    // Retain only the safe week values and statuses so switching language
    // relabels these cards without issuing a second authorized read.
    function inLanguage(language: NativeLanguage): PulseCard {
      const t = nativeUiText(language);
      const locale = language === 'es' ? 'es-US' : 'en-US';
      const zone = HISTORY_ZONE.abbreviation;
      const first = points[0], last = points[points.length - 1];
      const period = points.length > PULSE_HISTORY_STEP && first && last
        ? t('{start} to {end} · {zone}', { start: weekLabel(pulseText(first.week), locale), end: weekLabel(pulseText(last.week), locale), zone })
        : complete ? t('Last twelve weeks · {zone}', { zone })
        : startWeek ? t('Since the week of {date} · {zone}', { date: weekLabel(startWeek, locale), zone })
          : t('Weekly history starts after the first recorded week');
      const notes = [
        Object.hasOwn(DIRECTION, direction) ? t(DIRECTION[direction as keyof typeof DIRECTION]) : '',
        withheld ? t(withheld === 1 ? '{count} week was withheld to protect a small group.' : '{count} weeks were withheld to protect a small group.', { count: withheld }) : '',
        pending ? t(pending === 1
          ? '{count} week will show once its calendar months close with every week recorded.'
          : '{count} weeks will show once their calendar months close with every week recorded.', { count: pending }) : '',
        hasPoints ? '' : t('No week has been recorded yet.'),
      ].filter(Boolean).join(' ');
      return {
        id: `history-${level}-${measure}`,
        title: t(level === 'local' ? copy.localTitle : copy.title), category: copy.category, period,
        countedFrom: t(copy.countedFrom, { zone: HISTORY_ZONE.name[language] }), notCounted: t(copy.notCounted),
        privacy: t('Each stored week needed at least {floor} distinct people in every group, including each meeting and the part of a week that falls in another month; a small group withheld that whole week before it was stored.', { floor: privacyFloor }),
        rows: recorded ? weeks.map(({ week, value, hidden }) => ({ label: weekLabel(week, locale), value, ...(hidden ? { hidden } : {}) })) : [],
        // Record 12818 (android-advisor-164, android-admin-162): a run of weeks is
        // drawn as the Pulse design's columns (Mock A), newest in ink, not as a
        // stack of named bars each scaled to the busiest week.
        ...(recorded && weeks.length > 1 ? { trend: {
          series: t('check-ins'),
          latest: t('latest week shown'),
          marks: weeks.map(({ week }, place) => {
            const every = Math.ceil(weeks.length / AXIS_DATES), fromNewest = weeks.length - 1 - place;
            const name = t('Week of {date}', { date: weekLabel(week, locale) });
            return { axis: fromNewest % every === 0 ? weekAxis(week, locale) : '', name, spoken: name };
          }),
        } } : {}),
        message: notes || undefined,
      };
    }
    return [{ ...inLanguage('en'), [historyCopy]: inLanguage }];
  });
}

import { nativeCatalogLabel, nativeUiText, type NativeLanguage } from './nativeUiCopy';
import { addDays, formatZoneInstant, groupTimeZone, UNSET_GROUP_TIME_ZONE, zoneMidnight } from '../../../../src/lib/zoneTime.js';
import { deviceCalendarDay, parseDatabaseTimestamp } from './evidenceTimestamp';
import { mobileRegionalLocale, type OrganizationRegionalFormats } from './organizationRegionalFormats';
import type { PulseActivityWeek } from './pulseWeeklyActivity';
import { compareCodeUnits } from './compareText';

/**
 * One figure. On a card with `goals`, rows run in pairs (the recorded figure,
 * then the target or whole it is read against) and each carries the shared
 * `subject` (a meeting or notice title, possibly empty) and its `measure`
 * (the app-owned word for that figure, such as "checked in" or "quorum
 * target"). `label` stays the full name for the table and screen readers.
 */
export type PulseRow = {
  label: string; value: number; subject?: string; measure?: string;
  /**
   * Record 12818 (ios-coordinator-205) and standards 2.11: a period withheld
   * under the small-group floor stays in its place as a dashed Hidden slot,
   * never drawn as zero or left out. Its value is 0 and is never read.
   */
  hidden?: boolean;
  /** #13551: said in place of a number (a worksite has a Steward or none). Its value is 0 and is never read. */
  words?: string;
  /** #13551: the label is a name people gave (a worksite): shown as written, never looked up in the Spanish catalogue. */
  asWritten?: boolean;
};

export const PULSE_WORKLOAD_LABELS: Readonly<Record<string, string>> = Object.freeze({
  priority: 'Priority work',
  pending: 'Pending work',
  unread_docs: 'Unread documents',
  todos: 'To-dos',
  referrals: 'Referrals',
  ce_activities: 'Continuing education',
  assistance_requests: 'Assistance requests',
  aged_cases: 'Aged issues',
});
/**
 * A run of periods, oldest first, ending with the newest (the Pulse design's
 * Mock A, UX-UG-NATIVE-MEMBER-PULSE-CARDS-AS-MOCK-A-20261115). The
 * card frame draws the newest column in ink, writes its figure above it and
 * leads the card with that figure and its period's name. `marks` follow the
 * rows one for one: the axis letter, the headline name and the spoken name.
 */
export type PulseTrend = {
  /** The key's word for the columns (Mock A: "actions"). */
  series: string;
  /** The key's word for the newest column (Mock A: "this month"). */
  latest: string;
  marks: { axis: string; name: string; spoken: string }[];
};
/** A second measure over the trend's same periods, drawn as numbered badges. */
export type PulseComparison = { label: string; values: readonly number[] };
/**
 * What a ready-made chart's read came to. 'nothing': nobody to count, or too few
 * people to show, which look the same (#13551, 3c). 'not_open': an answer that
 * this chart is not for this role or chapter. 'unavailable': the read failed or
 * could not be checked.
 */
export type PulseCardState = 'loading' | 'ready' | 'missing' | 'withheld' | 'nothing' | 'locked' | 'calendar_unavailable' | 'not_open' | 'unavailable';
export type PulseCard = {
  id: string;
  /** Set by the ready-made charts At a glance repeats. */
  state?: PulseCardState;
  title: string;
  /** Voice holds the chapter poll and notices (#8926). */
  category: 'cases' | 'chapter' | 'meetings' | 'voice';
  period: string;
  /** The line under the title; the period is shown there when this is absent. */
  subtitle?: string;
  /**
   * The subtitle without its period, for when the page shows that period once
   * under its title (tooling ledger 1496).
   */
  subtitleWithoutPeriod?: string;
  /** #13551: the card's headline when it is not a run of periods: 6 "of 8 worksites", 42 "of 100". */
  hero?: { figure: string; name: string };
  trend?: PulseTrend;
  comparison?: PulseComparison;
  activityWeek?: PulseActivityWeek;
  countedFrom: string;
  notCounted: string;
  privacy?: string;
  rows: PulseRow[];
  /** Rows are (figure, target) pairs, drawn as one bar per pair with the target marked. */
  goals?: boolean;
  /**
   * Rows are 0-100 health scores (#12818, ios-advisor-024, android-advisor-046):
   * each bar is drawn on a true 0-100 track in its health band's colour, never
   * scaled to the top chapter.
   */
  healthScores?: boolean;
  /**
   * Rows are the parts of one total (a poll's options; record 12818,
   * ios-member-178): each bar is its share of all the rows together, so 34 of
   * 86 votes fills 40% of its track, never the whole track as the leader.
   */
  partsOfTotal?: boolean;
  /**
   * Rows are different measures (a count, a streak, points): no chart puts them
   * on one scale, so the card lists each figure by name (record #12818,
   * android-member-033, ios-member-027,
   * android-steward-074, ios-steward-086).
   */
  separateMeasures?: boolean;
  /**
   * A count that waits on the reader (record #12818, ios-admin-113): drawn as
   * an amber figure with its words and a "Waiting on you" pill under the card's
   * listed figures, never as a bar.
   */
  waiting?: { value: number; words: string };
  unavailable?: boolean;
  /** Under way with figures not yet shown (a poll while its results are hidden): a customized Pulse keeps the card and its action. */
  open?: boolean;
  message?: string;
};

/** App words are localized; a name people gave (a worksite) stays as written. */
export const pulseRowName = (row: PulseRow, catalogLabel: (text: string) => string) => row.asWritten ? row.label : catalogLabel(row.label);

/** The two series of a run of periods, or nothing when their figures do not pair up. */
export function chartComparison(rows: readonly PulseRow[], trend?: PulseTrend, comparison?: PulseComparison) {
  if (!rows.length || !trend || !comparison || trend.marks.length !== rows.length || comparison.values.length !== rows.length
    || comparison.values.some((value) => !Number.isSafeInteger(value) || value < 0)) return null;
  return { series: trend.series, ...comparison };
}

/** Fixed, app-owned headings. Saved chart titles and record names stay as written. */
/**
 * "the time frame shows once" means no frame is repeated,
 * never that a real frame is hidden. The frame every shown card shares shows
 * once under the Pulse title and leaves those cards; a card whose frame differs
 * keeps its own line; when the shown cards share no frame, or a saved chart
 * with its own frame is drawn beside them, nothing moves to the top.
 */
export function sharedPulsePeriod(cards: readonly Pick<PulseCard, 'period'>[], savedChartsDrawn: number): string | null {
  const first = cards[0];
  if (!first || savedChartsDrawn > 0) return null;
  return cards.every((card) => card.period === first.period) ? first.period : null;
}

/** How many saved charts a Pulse slot draws: the saved layout's, or every chart without one. */
export function savedPulseChartsDrawn(charts: readonly { id: string; pinned?: boolean }[] | null, order: readonly string[] | null | undefined, catalogueShown = true): number {
  // Pinned charts always draw; the rest only while the catalogue slot is shown
  // (a member's category filter hides it; tooling ledger 1496).
  const drawn = (charts ?? []).filter((chart) => chart.pinned || catalogueShown);
  if (!drawn.length) return 0;
  return order ? order.filter((id) => drawn.some((chart) => chart.id === id)).length : drawn.length;
}

export function staffPulseHeading(label: string, language: NativeLanguage): string {
  return nativeCatalogLabel(language, label);
}

// #9496: neutralTitle marks a title that is the neutral line (type · step);
// caseType and step let a screen name that type the organization's way.
export type PulseCase = { id: string; reference: string; title: string; deadline: string | null; status: string; timeZone?: string | null; caseType?: string; step?: string; neutralTitle?: boolean };
export type PulseDeadline = { caseID: string; label: string; dueAt: string; timeZone?: string | null };
export type PulsePerson = { id: string; name: string; score: number | null; scoreHidden: boolean; lastActivity: string | null };
export type PulsePeople = {
  level: 'steward' | 'chapter' | 'local';
  members: PulsePerson[];
  groups: { id: string; name: string; count: number | null; score: number | null; withheld: boolean }[];
  floor: number;
};

export function pulseObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
export function pulseRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(pulseObject) : [];
}
export function pulseCount(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}
export function pulseText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
export function pulseDate(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value)) ? value : null;
}

export function normalizePulsePeople(value: unknown, level: PulsePeople['level']): PulsePeople {
  const root = pulseObject(value);
  if (root.level !== level || !Array.isArray(root.members) || !Array.isArray(root.groups)) throw new Error('People could not be verified.');
  const floor = Math.max(10, pulseCount(root.floor) ?? 10);
  return {
    level, floor,
    // Defense in depth: aggregate responses can never render a person, even
    // if a future server version accidentally includes a members property.
    members: level !== 'steward' ? [] : pulseRows(root.members).filter((row) => pulseText(row.id) && pulseText(row.name)).map((row) => {
      const scoreHidden = row.scoreHidden !== false;
      const score = pulseCount(row.score);
      return {
        id: pulseText(row.id), name: pulseText(row.name), scoreHidden,
        score: !scoreHidden && score !== null && score <= 100 ? score : null,
        lastActivity: scoreHidden ? null : pulseDate(row.lastActivity),
      };
    }),
    groups: pulseRows(root.groups).map((row) => {
      const count = pulseCount(row.count);
      const withheld = row.withheld !== false || count === null || count < floor;
      const score = pulseCount(row.score);
      return { id: pulseText(row.id), name: pulseText(row.name), withheld, count: withheld ? null : count, score: !withheld && score !== null && score <= 100 ? score : null };
    }),
  };
}

export const PULSE_HEALTH_BANDS: readonly {
  min: number;
  max: number;
  label: Readonly<Record<NativeLanguage, string>>;
}[] = [
  { min: 0, max: 24, label: { en: 'Critical', es: 'Crítico' } },
  { min: 25, max: 44, label: { en: 'Concerning', es: 'Preocupante' } },
  { min: 45, max: 64, label: { en: 'Moderate', es: 'Moderado' } },
  { min: 65, max: 84, label: { en: 'Healthy', es: 'Saludable' } },
  { min: 85, max: 100, label: { en: 'Excellent', es: 'Excelente' } },
];

export function pulseTier(score: number | null, language: NativeLanguage = 'en'): { index: number; label: string } {
  if (score === null || !Number.isFinite(score) || score < 0 || score > 100) {
    return { index: -1, label: language === 'es' ? 'Actividad insuficiente' : 'Not enough activity' };
  }
  const index = PULSE_HEALTH_BANDS.findIndex(({ max }) => score <= max);
  return { index, label: PULSE_HEALTH_BANDS[index]!.label[language] };
}

/** The axis names under Pulse bars are drawn at this size (PulseCatalog). */
export const PULSE_BAR_AXIS_FONT_SIZE = 8.5;
const PULSE_BAR_AXIS_MAX_LINES = 2;
// Average glyph advance as a share of the font size, kept wide so a name
// the helper accepts still fits its slot in the bundled typefaces.
const PULSE_BAR_AXIS_CHAR_WIDTH = 0.58;

/**
 * Category names for the axis under a breakdown's bars (#9341), wrapped by
 * whole words into at most two lines per bar slot. Returns null when any
 * name cannot fit whole: those charts keep their labelled list under the
 * bars instead of showing clipped or split words. Trend cards do not use
 * this; their period marks already name the axis.
 */
export function pulseBarAxisLabels(rows: readonly PulseRow[], plotWidth = 270): string[][] | null {
  if (!rows.length || !(plotWidth > 0)) return null;
  const slot = plotWidth / rows.length;
  const charsPerLine = Math.floor((slot - 6) / (PULSE_BAR_AXIS_FONT_SIZE * PULSE_BAR_AXIS_CHAR_WIDTH));
  if (charsPerLine < 1) return null;
  const wrapped: string[][] = [];
  for (const row of rows) {
    const words = row.label.split(/\s+/).filter(Boolean);
    if (!words.length || words.some((word) => word.length > charsPerLine)) return null;
    const lines: string[] = [];
    for (const word of words) {
      const current = lines[lines.length - 1];
      if (current === undefined || current.length + 1 + word.length > charsPerLine) lines.push(word);
      else lines[lines.length - 1] = `${current} ${word}`;
    }
    if (lines.length > PULSE_BAR_AXIS_MAX_LINES) return null;
    wrapped.push(lines);
  }
  return wrapped;
}

// The words a goal bar uses for its two figures. They are translated here,
// not through the shared catalogue, so a member-written poll option or label
// that happens to read "read" or "quorum" is never renamed.
const PULSE_GOAL_MEASURES: Readonly<Record<string, string>> = Object.freeze({
  'checked in': 'registraron asistencia',
  'quorum target': 'quórum requerido',
  quorum: 'quórum',
  read: 'leyeron',
  audience: 'destinatarios',
  'Votes cast': 'Votos emitidos',
  'Vote quorum target': 'Quórum requerido de la votación',
});
export function pulseGoalMeasure(measure: string, language: NativeLanguage): string {
  return language === 'es' && Object.hasOwn(PULSE_GOAL_MEASURES, measure) ? PULSE_GOAL_MEASURES[measure]! : measure;
}

/** One recorded figure read against its target (a `goals` card's row pair). */
export type PulseGoal = { subject: string; value: number; measure: string; target: number; targetMeasure: string };

/** A `goals` card's row pairs, or null when the rows are not whole, named pairs. */
export function pulseGoals(rows: readonly PulseRow[]): PulseGoal[] | null {
  if (!rows.length || rows.length % 2) return null;
  const goals: PulseGoal[] = [];
  for (let index = 0; index < rows.length; index += 2) {
    const figure = rows[index]!, target = rows[index + 1]!;
    if (!figure.measure || !target.measure || (figure.subject ?? '') !== (target.subject ?? '')) return null;
    goals.push({ subject: figure.subject ?? '', value: figure.value, measure: figure.measure, target: target.value, targetMeasure: target.measure });
  }
  return goals;
}

/**
 * How a card draws its figures. A run of periods keeps its columns (Mock A).
 * One figure is a number, not a one-column chart. Figure-and-target pairs are
 * one bar each with the target marked. A breakdown keeps columns only when
 * every column can be named on the axis; otherwise each bar sits under its
 * own name, so no column is left unnamed above a second list of the same
 * figures.
 */
export type PulseShape = 'trend' | 'figure' | 'goals' | 'columns' | 'bars' | 'list';
export function pulseShape(card: Pick<PulseCard, 'rows' | 'hero' | 'trend' | 'goals' | 'healthScores' | 'separateMeasures'>, names: readonly string[] = card.rows.map((row) => row.label), plotWidth = 270): PulseShape {
  if (card.trend && card.trend.marks.length === card.rows.length && card.rows.length > 1) return 'trend';
  if (card.separateMeasures && card.rows.length > 1) return 'list';
  if (card.goals && pulseGoals(card.rows)) return 'goals';
  // Scores keep their named bars, where the track shows the full 0-100 scale.
  if (card.healthScores && card.rows.length) return 'bars';
  // Words, a Hidden slot or one line under a headline are read by name.
  if (card.rows.some((row) => row.words !== undefined) || (card.hero && card.rows.length === 1)) return 'list';
  if (card.rows.some((row) => row.hidden)) return 'bars';
  if (card.rows.length === 1) return 'figure';
  return pulseBarAxisLabels(card.rows.map((row, index) => ({ ...row, label: names[index] ?? row.label })), plotWidth) ? 'columns' : 'bars';
}

/**
 * The top of a column chart's scale. Whole-number data gets an even top, so
 * the midline is a whole number too (never "18.5 cases").
 */
// Record 12818 (ios-member-175): the top of
// a chart's scale is twice a round step (1, 2, 2.5, 3, 4, 5, 6 or 8 times a
// power of ten) with about 10% room above the tallest column, so its midline
// and top read as round numbers (0 / 250 / 500, not 0 / 227 / 454). A count
// chart's step is a whole number, so its midline stays whole.
const SCALE_ROOM = 1.1;
const SCALE_STEPS: readonly number[] = [1, 2, 2.5, 3, 4, 5, 6, 8];

export function pulseScaleTop(values: readonly number[]): number {
  const peak = Math.max(1, ...values);
  const whole = values.every(Number.isInteger);
  for (let power = Math.floor(Math.log10(peak / 2)) - 1; ; power += 1) {
    const unit = 10 ** power;
    for (const step of SCALE_STEPS) {
      const size = step * unit;
      if (whole && !Number.isInteger(size)) continue;
      if (2 * size >= peak * SCALE_ROOM) return Number((2 * size).toPrecision(12));
    }
  }
}

export function pulseUpdated(at: Date, language: NativeLanguage = 'en', zone: string = UNSET_GROUP_TIME_ZONE, formats?: OrganizationRegionalFormats | null): string {
  const t = nativeUiText(language);
  const stamp: string | null = formatZoneInstant(at, language, zone, formats ?? null);
  return stamp ? t('Updated {stamp}', { stamp }) : t('Update time unavailable');
}

const CIVIL_DEADLINE = /^\d{4}-\d{2}-\d{2}$/;

export function pulseDeadlineLabel(value: string, language: NativeLanguage = 'en', viewerZone: string = UNSET_GROUP_TIME_ZONE, formats?: OrganizationRegionalFormats | null, storedZone?: string | null): string {
  const unavailable = nativeUiText(language)('Deadline unavailable');
  if (CIVIL_DEADLINE.test(value)) {
    return deviceCalendarDay(value, mobileRegionalLocale(language, formats), { dateOnly: true, regionalFormats: formats }) ?? unavailable;
  }
  const instant = parseDatabaseTimestamp(value);
  const stamp: string | null = formatZoneInstant(instant, language, viewerZone, formats ?? null);
  if (!stamp) return unavailable;
  const groupZone: string = storedZone ? groupTimeZone(storedZone) : viewerZone;
  const groupStamp: string | null = groupZone === viewerZone ? null : formatZoneInstant(instant, language, groupZone, formats ?? null);
  return groupStamp && groupStamp !== stamp ? `${stamp} · ${groupStamp}` : stamp;
}

function deadlineStamp(value: string, zone: string): number {
  // A civil deadline lasts through the end of its case's day.
  if (CIVIL_DEADLINE.test(value)) {
    if (!deviceCalendarDay(value, 'en-US', { dateOnly: true })) return NaN;
    const boundary: Date | null = zoneMidnight(addDays(value, 1), zone);
    return boundary ? boundary.getTime() - 1 : NaN;
  }
  return parseDatabaseTimestamp(value)?.getTime() ?? NaN;
}

export function nextStewardDeadline(cases: readonly PulseCase[], deadlines: readonly PulseDeadline[], now: number, language: NativeLanguage = 'en', viewerZone: string = UNSET_GROUP_TIME_ZONE) {
  const candidates: { item: PulseCase; label: string; dueAt: string; timeZone?: string | null; stamp: number }[] = [];
  const add = (item: PulseCase, label: string, dueAt: string, timeZone: string | null | undefined) => {
    const stamp = deadlineStamp(dueAt, timeZone ? groupTimeZone(timeZone) : viewerZone);
    if (Number.isFinite(stamp) && stamp <= now + 7 * 86400000) candidates.push({ item, label, dueAt, timeZone, stamp });
  };
  for (const item of cases) {
    if (item.status !== 'active') continue;
    if (item.deadline) add(item, nativeUiText(language)('Issue deadline'), item.deadline, item.timeZone);
    for (const deadline of deadlines) if (deadline.caseID === item.id) add(item, deadline.label, deadline.dueAt, deadline.timeZone ?? item.timeZone);
  }
  return candidates.sort((a, b) => a.stamp - b.stamp || compareCodeUnits(a.item.id, b.item.id))[0] ?? null;
}

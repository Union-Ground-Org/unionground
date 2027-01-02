// #14120: the phone staff desks' period figures and trends, from the same three
// period reads as the website desks (record #13252, PR #13918:
// public.get_coordinator_desk_trends, get_advisor_desk_trends and
// get_admin_desk_trends). The read sends numbers and reasons, never words. This
// is the phone's copy of the website's model
// (src/components/staffDesk/deskTrends.js and StaffDeskFigures.jsx): those
// files load the web catalogue and stylesheets, which the apps cannot import.
// A Week, Month, Year switch, month
// first; every value floored on the server; a period the records
// cannot prove marked History unavailable. #14680:
// the President desk screen draws
// get_vp_desk_trends with the same card; the VP Home keeps its desk numbers, so
// trendRoleOf leaves it out.
import { isTimeZone, zoneLabel } from '../../../../src/lib/zoneTime.js';
import type { NativeLanguage, NativeUiKey } from './nativeUiCopy';
import { mobileScreenFormatter } from './organizationRegionalFormats';

export type DeskUnit = 'week' | 'month' | 'year';
export const DESK_UNITS: readonly DeskUnit[] = ['week', 'month', 'year'];
export type TrendRole = 'coordinator' | 'advisor' | 'admin' | 'vp';
export const TREND_ROLES: readonly TrendRole[] = ['coordinator', 'advisor', 'admin', 'vp'];
export type DeskReason = 'small_group' | 'history_unavailable';
export type DeskPoint = { start: string; value: number | null; reason?: DeskReason };
export type DeskFigure = {
  key: string;
  label: NativeUiKey;
  unit: 'count' | 'percent';
  goodWhen?: 'up' | 'down';
  value: number | null;
  reason?: DeskReason;
  /** Absent when there is no earlier period; null when it is withheld or not on record. */
  previous?: number | null;
  previousReason?: DeskReason;
  history: DeskPoint[];
};
// restrictedOpen: the Advisor read's count of restricted open cases, counted
// only and never opened (#14655); null when absent or not released.
// chapterId / chapterName / hasOtherChapters: the chapter the Advisor read
// counted and whether the local has other chapters (#16328). Absent on a
// legacy answer, which still parses.
export type DeskTrends = {
  unit: DeskUnit;
  floor: number;
  timeZone: string | null;
  chapterId?: string | null;
  chapterName?: string | null;
  hasOtherChapters?: boolean | null;
  figures: DeskFigure[];
  restrictedOpen: number | null;
};

const DEFAULT_FLOOR = 25;

/** The desk's role when its Home reads period figures, otherwise null. */
export function trendRoleOf(role: string | null | undefined): Exclude<TrendRole, 'vp'> | null {
  return role === 'coordinator' || role === 'advisor' || role === 'admin' ? role : null;
}

/** The one period read each desk draws from. Literal names, checked against the database contract. */
export function deskTrendsRead(role: TrendRole): 'get_coordinator_desk_trends' | 'get_advisor_desk_trends' | 'get_admin_desk_trends' | 'get_vp_desk_trends' {
  return role === 'coordinator' ? 'get_coordinator_desk_trends' : role === 'advisor' ? 'get_advisor_desk_trends'
    : role === 'vp' ? 'get_vp_desk_trends' : 'get_admin_desk_trends';
}

// Each desk's figures in the website desk's order and words (src/views/*View.jsx).
const FIGURES: Record<TrendRole, ReadonlyArray<{ key: string; label: NativeUiKey }>> = {
  coordinator: [
    { key: 'openCases', label: 'Open issues in your queue' },
    { key: 'dueThisWeek', label: 'Due this week' },
    { key: 'inArbitration', label: 'In arbitration' },
    { key: 'resolved', label: 'Resolved issues' },
    { key: 'resolutionRate', label: 'Resolution rate' },
  ],
  advisor: [
    { key: 'membersCovered', label: 'People counted for coverage' },
    { key: 'openGrievances', label: 'Open issues' },
    { key: 'resolvedGrievances', label: 'Resolved issues' },
    { key: 'resolutionRate', label: 'Resolution rate' },
    { key: 'stewardCount', label: 'Active committee members' },
  ],
  admin: [
    { key: 'eventsHeld', label: 'Meetings held' },
    { key: 'roleGrants', label: 'Staff roles granted' },
    { key: 'adminActions', label: 'Admin actions recorded' },
  ],
  vp: [
    { key: 'openCases', label: 'Open issues' },
    { key: 'resolvedCases', label: 'Resolved issues' },
    { key: 'votesCast', label: 'Votes cast' },
    { key: 'membersJoined', label: 'Workers who joined' },
    { key: 'membersLeft', label: 'Workers who left' },
  ],
};

/** The figure keys a desk shows, in order. */
export function deskFigureKeys(role: TrendRole): string[] {
  return FIGURES[role].map((figure) => figure.key);
}

/** The labels a desk shows, in order, for loading and failed tiles. */
export function deskFigureLabels(role: TrendRole): NativeUiKey[] {
  return FIGURES[role].map((figure) => figure.label);
}

// The scope line the website desk shows above its figures; Admin has none.
const SCOPES: Partial<Record<TrendRole, NativeUiKey>> = {
  coordinator: 'These figures include issues from the campaigns covered by your Issue queue, plus issues shared with you.',
  advisor: 'Workers and issues you can see in this campaign.',
};

export function deskTrendsScope(role: TrendRole): NativeUiKey | undefined {
  return SCOPES[role];
}

// #14655: the Advisor desk counts restricted cases and says
// so, in the website desk's words (advisor.restrictedCounted).
export function deskRestrictedNote(role: TrendRole, count: number | null | undefined): NativeUiKey | null {
  if (role !== 'advisor' || typeof count !== 'number' || count <= 0) return null;
  return count === 1
    ? '{count} of these open issues is restricted, counted only: its details stay with the committee member and campaign lead assigned to it.'
    : '{count} of these open issues are restricted, counted only: their details stay with the committee member and campaign lead assigned to them.';
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/u;

function calendarDay(value: unknown): Date | null {
  const match = typeof value === 'string' ? DAY.exec(value) : null;
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A period's name from its first day: "Dec 7" by week, "Dec" by month, "2026" by year. */
export function deskPeriodName(start: string, unit: DeskUnit, language: NativeLanguage): string {
  const day = calendarDay(start);
  if (!day) return '';
  const options: Intl.DateTimeFormatOptions = unit === 'year' ? { year: 'numeric' }
    : unit === 'week' ? { month: 'short', day: 'numeric' }
      : { month: 'short' };
  // Built at UTC midnight and read back in UTC, so no zone moves the day.
  return mobileScreenFormatter(language === 'es' ? 'es-US' : 'en-US', { ...options, timeZone: 'UTC' }).format(day);
}

/** The group's zone as its short name today ("EST"), for the "Times in" line (2.5). */
export function deskZoneName(timeZone: string | null, now: Date = new Date()): string | null {
  return timeZone && isTimeZone(timeZone) ? zoneLabel(now, timeZone) : null;
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {});
const numberOr = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const reasonOf = (value: unknown): DeskReason => (value === 'history_unavailable' ? 'history_unavailable' : 'small_group');

/**
 * The read's payload as the desk's figures, or null when it is malformed (the
 * card then says the figures could not load, never 0). A key the payload
 * lacks is left out; a value the server withheld keeps its reason.
 */
export function deskTrendsFromPayload(payload: unknown, role: TrendRole): DeskTrends | null {
  const data = record(payload);
  const periods: unknown[] | null = Array.isArray(data.periods) ? data.periods : null;
  const figures = data.figures && typeof data.figures === 'object' ? record(data.figures) : null;
  const unit = data.unit;
  if (!periods || !figures || (unit !== 'week' && unit !== 'month' && unit !== 'year')) return null;
  const chapterId = typeof data.chapterId === 'string' && data.chapterId.trim() ? data.chapterId : null;
  const chapterName = typeof data.chapterName === 'string' && data.chapterName.trim() ? data.chapterName : null;
  // #16328: a read that names a chapter id without its name must never fall
  // back to painting its figures under a stale chapter name.
  if (chapterId && !chapterName) return null;
  const hasOtherChapters = typeof data.hasOtherChapters === 'boolean' ? data.hasOtherChapters : null;
  const starts: unknown[] = periods.map((period: unknown) => record(period).start);
  if (starts.some((start) => !calendarDay(start))) return null;
  const shown: DeskFigure[] = [];
  for (const { key, label } of FIGURES[role]) {
    if (!(key in figures)) continue;
    const figure = record(figures[key]);
    const history: unknown[] | null = Array.isArray(figure.history) ? figure.history : null;
    const reasons: unknown[] = Array.isArray(figure.reasons) ? figure.reasons : [];
    if (!history || history.length !== periods.length) return null;
    const points: DeskPoint[] = history.map((raw: unknown, index: number) => {
      const value = numberOr(raw);
      return value === null ? { start: String(starts[index]), value: null, reason: reasonOf(reasons[index]) } : { start: String(starts[index]), value };
    });
    const last = points.at(-1);
    const before = points.length > 1 ? points.at(-2) : undefined;
    shown.push({
      key, label,
      unit: figure.unit === 'percent' ? 'percent' : 'count',
      ...(figure.goodWhen === 'up' || figure.goodWhen === 'down' ? { goodWhen: figure.goodWhen } : {}),
      value: last?.value ?? null,
      ...(last?.reason ? { reason: last.reason } : {}),
      ...(before ? { previous: before.value, ...(before.reason ? { previousReason: before.reason } : {}) } : {}),
      history: points,
    });
  }
  const floor = data.floor;
  return {
    unit,
    floor: typeof floor === 'number' && Number.isInteger(floor) && floor > 0 ? floor : DEFAULT_FLOOR,
    timeZone: typeof data.timeZone === 'string' ? data.timeZone : null,
    chapterId,
    chapterName,
    hasOtherChapters,
    figures: shown,
    restrictedOpen: typeof data.restrictedOpen === 'number' && Number.isInteger(data.restrictedOpen) && data.restrictedOpen >= 0 ? data.restrictedOpen : null,
  };
}

export type FigureChange =
  | { kind: 'hidden' } | { kind: 'first' } | { kind: 'previousHidden' } | { kind: 'previousUnavailable' }
  | { kind: 'same'; change: 0 }
  | { kind: 'up' | 'down'; change: number; tone: 'good' | 'bad' | 'neutral' };

/** The change since the last period, as the website's tiles word and colour it. */
export function deskFigureChange(figure: DeskFigure): FigureChange {
  const value = numberOr(figure.value);
  if (value === null) return { kind: 'hidden' };
  if (figure.previous === undefined) return { kind: 'first' };
  const previous = numberOr(figure.previous);
  if (previous === null) return { kind: figure.previousReason === 'history_unavailable' ? 'previousUnavailable' : 'previousHidden' };
  const change = Math.round((value - previous) * 10) / 10;
  if (change === 0) return { kind: 'same', change: 0 };
  const kind = change > 0 ? 'up' : 'down';
  const tone = !figure.goodWhen ? 'neutral' : figure.goodWhen === kind ? 'good' : 'bad';
  return { kind, change: Math.abs(change), tone };
}

/**
 * The selected period's resolution rate and the two counts behind it, for
 * the Coordinator's Resolution rate sheet. Null unless all three
 * are shown: the sentence never names a withheld count.
 */
export function deskResolutionBasis(trends: DeskTrends | null): { rate: number; resolved: number; total: number } | null {
  const byKey = new Map((trends?.figures ?? []).map((figure) => [figure.key, figure]));
  const rate = numberOr(byKey.get('resolutionRate')?.value);
  const resolved = numberOr(byKey.get('resolved')?.value);
  const open = numberOr(byKey.get('openCases')?.value);
  if (rate === null || resolved === null || open === null) return null;
  return { rate, resolved, total: resolved + open };
}

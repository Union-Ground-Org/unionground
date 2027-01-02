import { useCallback, useEffect, useRef, useState } from "react";
import { localeFor } from "../../lib/i18n.js";
import { isTimeZone, zoneLabel } from "../../lib/zoneTime.js";
import { DESK_UNITS } from "./StaffDeskFigures.jsx";

// The staff desks' period reads (get_coordinator_desk_trends,
// get_advisor_desk_trends, get_admin_desk_trends; the President's
// get_vp_desk_trends) turned into the figures the
// StaffDeskFigures part draws. The read sends numbers and reasons, never
// words: labels are the desk's own, and period names are drawn here from each
// period's first day in the reader's language. The desk has a Week / Month / Year switch, every
// value is floored on the server, and a period the records cannot prove is marked as such.

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/u;
const REASONS = new Set(["small_group", "history_unavailable"]);

function calendarDay(value) {
  const match = typeof value === "string" ? DAY.exec(value) : null;
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A period's name from its first day: "Dec 7" by week, "Dec" by month, "2026" by year. */
export function periodName(start, unit, lang) {
  const day = calendarDay(start);
  if (!day) return "";
  const options = unit === "year" ? { year: "numeric" }
    : unit === "week" ? { month: "short", day: "numeric" }
      : { month: "short" };
  // The day was built at UTC midnight, so it is read back in UTC: no zone moves it.
  return new Intl.DateTimeFormat(localeFor(lang), { ...options, timeZone: "UTC" }).format(day);
}

/** The group's zone as its short name today ("EST"), for the chart's "Times in" line (2.5); the English label in either language, as zoneLabel gives it. */
export function zoneName(timeZone, now = new Date()) {
  return isTimeZone(timeZone) ? zoneLabel(now, timeZone) : null;
}

/**
 * The selected period's resolution rate and the two counts behind it
 * (resolved in the period, open at its end), from a Coordinator period read,
 * for the breakdown the Resolution rate tile opens. Null when the read is
 * not ready or malformed. A withheld value keeps its reason.
 */
export function resolutionPeriod(payload, lang) {
  const shaped = payload ? figuresFromDeskTrends(payload, { openCases: "", resolved: "", resolutionRate: "" }, lang) : null;
  const byKey = Object.fromEntries((shaped?.figures ?? []).map((figure) => [figure.key, figure]));
  if (!byKey.resolutionRate || !byKey.resolved || !byKey.openCases) return null;
  const pick = (figure) => ({ value: figure.value, reason: figure.reason });
  return { unit: shaped.unit, floor: shaped.floor, rate: pick(byKey.resolutionRate), resolved: pick(byKey.resolved), open: pick(byKey.openCases) };
}

/**
 * The read's payload as { unit, floor, zone, figures, restrictedOpen } for
 * StaffDeskFigures (restrictedOpen: the Advisor read's count of restricted
 * open cases, counted only,; null when absent or not released),
 * or null when it is malformed (the desk then says the figures cannot load,
 * never 0). `labels` maps each figure key the desk shows to its label, in the
 * desk's order; a key the payload lacks is left out.
 */
export function figuresFromDeskTrends(payload, labels, lang) {
  const periods = Array.isArray(payload?.periods) ? payload.periods : null;
  const figures = payload?.figures && typeof payload.figures === "object" ? payload.figures : null;
  if (!periods || !figures || !DESK_UNITS.includes(payload.unit)) return null;
  const chapterId = typeof payload.chapterId === "string" && payload.chapterId.trim() ? payload.chapterId : null;
  const chapterName = typeof payload.chapterName === "string" && payload.chapterName.trim() ? payload.chapterName : null;
  // A read that names a chapter id without its display name must never
  // fall back to painting its figures under a stale chapter name.
  if (chapterId && !chapterName) return null;
  const hasOtherChapters = typeof payload.hasOtherChapters === "boolean" ? payload.hasOtherChapters : null;
  const names = periods.map((period) => periodName(period?.start, payload.unit, lang));
  if (names.some((name) => !name)) return null;
  const shown = [];
  for (const [key, label] of Object.entries(labels)) {
    const figure = figures[key];
    if (!figure) continue;
    const history = Array.isArray(figure.history) ? figure.history : null;
    const reasons = Array.isArray(figure.reasons) ? figure.reasons : [];
    if (!history || history.length !== periods.length) return null;
    const points = history.map((value, index) => {
      const number = typeof value === "number" && Number.isFinite(value) ? value : null;
      const reason = number === null ? (REASONS.has(reasons[index]) ? reasons[index] : "small_group") : undefined;
      return { label: names[index], value: number, ...(reason ? { reason } : {}) };
    });
    const last = points.at(-1);
    const before = points.length > 1 ? points.at(-2) : undefined;
    shown.push({
      key, label, unit: figure.unit === "percent" ? "percent" : "count",
      goodWhen: figure.goodWhen === "up" || figure.goodWhen === "down" ? figure.goodWhen : undefined,
      value: last?.value ?? null, reason: last?.reason,
      previous: before ? before.value : undefined, previousReason: before?.reason,
      history: points,
    });
  }
  return {
    unit: payload.unit,
    floor: Number.isInteger(payload.floor) && payload.floor > 0 ? payload.floor : 25,
    zone: zoneName(payload.timeZone),
    chapterId,
    chapterName,
    hasOtherChapters,
    figures: shown,
    restrictedOpen: Number.isInteger(payload.restrictedOpen) && payload.restrictedOpen >= 0 ? payload.restrictedOpen : null,
  };
}

/**
 * Loads a desk's period read for the chosen unit (month first). A failed or
 * malformed read is an error the desk shows with Try again; a later answer
 * for an earlier unit is dropped.
 */
export function useDeskTrends(loadTrends, firstUnit = null) {
  const [unit, setUnit] = useState(DESK_UNITS.includes(firstUnit) ? firstUnit : "month");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ status: "loading", payload: null });
  const latest = useRef(0);
  useEffect(() => {
    if (typeof loadTrends !== "function") return undefined;
    const ticket = latest.current + 1;
    latest.current = ticket;
    setState((current) => ({ status: "loading", payload: current.payload }));
    Promise.resolve().then(() => loadTrends(unit)).then(
      (payload) => { if (latest.current === ticket) setState({ status: "ready", payload }); },
      () => { if (latest.current === ticket) setState({ status: "error", payload: null }); },
    );
    return undefined;
  }, [loadTrends, unit, attempt]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { unit, setUnit, retry, ...state };
}

// BUG-UG-CASE-DEADLINE-MEMBER-AND-STAFF-READ-DIFFERENT-DATES-20261110:
// the date a case runs to first, and which deadline it is. Staff What to do
// next ranks on private.case_next_deadline and get_case_queue_next_actions
// names that date (dueKind, dueLabel); the member's My cases card and Home, on
// web and native, pick it here from the member's own casework_deadlines rows
// by the same rule, so both sides show one date with one label:
// - an open step deadline is a row whose status is active, extended or
// missed (a missed one stays until staff record it met or waived), dated by
// its calendar day in the zone it was set in (its time_zone);
// - compare each open step's civil days left in its own stored zone first;
// break step ties by due_at to the microsecond, then UUID;
// - a step wins only when it has fewer days left than the case's own
// date (counted in the case's stored zone), or the case has no date;
// - otherwise the case's own deadline is shown, exactly as before;
// - a deadline without a stored zone reads the held clock, and one whose zone
// this engine does not know reads UTC, never another region (groupTimeZone).
// The result carries the zone its days are counted on (timeZone).
// Pure and catalogue-free: the native app imports it.
import { filingTimeZone } from "./ulpDeadline.js";
import { filingClock, groupTimeZone, zoneDay } from "./zoneTime.js";
import { localeFor } from "./i18n/format.js";

export const OPEN_STEP_DEADLINE_STATUSES = Object.freeze(["active", "extended", "missed"]);
const OPEN = new Set(OPEN_STEP_DEADLINE_STATUSES);
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// Date-only values name a calendar day, never midnight in a zone.
function stepDay(dueAt, zone) {
  if (typeof dueAt !== "string" || !dueAt) return null;
  return DATE_ONLY.test(dueAt) ? dueAt : zoneDay(dueAt, zone);
}

// Whole calendar days from today in the zone to a YYYY-MM-DD day.
function daysLeft(day, zone, now) {
  const today = zoneDay(now, zone);
  if (!today) return null;
  return (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
}

function order(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

// Postgres keeps microseconds and Date.parse keeps milliseconds, so the
// sub-millisecond digits break what would otherwise read as a tie.
function instant(dueAt) {
  const micros = /T\d{2}:\d{2}:\d{2}\.(\d+)/.exec(dueAt)?.[1] ?? "";
  return { ms: Date.parse(dueAt), sub: Number(micros.padEnd(6, "0").slice(3, 6)) };
}

function compareStepInstants(left, right) {
  return (left.at.ms - right.at.ms) || (left.at.sub - right.at.sub)
    || order(String(left.row.id ?? "").toLowerCase(), String(right.row.id ?? "").toLowerCase());
}

// Recover the source of a loaded choice without re-ranking clocks in other
// zones: their relative days left can change after the desk snapshot loads.
export function sourceStepDeadline(selected, rows) {
  if (selected?.kind !== "step" || !Array.isArray(rows)) return null;
  return rows.filter((row) => row && OPEN.has(row.status) && (row.label ?? "") === selected.label
    && groupTimeZone(row.time_zone) === selected.timeZone && stepDay(row.due_at, selected.timeZone) === selected.dueOn)
    .map((row) => ({ row, at: instant(row.due_at) }))
    .sort(compareStepInstants)[0]?.row ?? null;
}

/**
 * @param {string | null | undefined} caseDeadline the case's own YYYY-MM-DD deadline
 * @param {ReadonlyArray<{ id?: string, label?: string, due_at?: string, status?: string, time_zone?: string }>} [stepDeadlines]
 * @param {{ caseTimeZone?: string | null, now?: Date }} [options] the case's stored zone, and the moment "today" is read at
 * @returns {{ kind: "step" | "case", label: string | null, dueOn: string, missed: boolean, timeZone: string } | null}
 */
export function caseNextDeadline(caseDeadline, stepDeadlines = [], { caseTimeZone = null, now = new Date() } = {}) {
  const own = typeof caseDeadline === "string" && DATE_ONLY.test(caseDeadline) ? caseDeadline : null;
  const ownZone = groupTimeZone(caseTimeZone);
  const step = (Array.isArray(stepDeadlines) ? stepDeadlines : [])
    .filter((row) => row && OPEN.has(row.status))
    .map((row) => {
      const zone = groupTimeZone(row.time_zone);
      const day = stepDay(row.due_at, zone);
      return day ? { row, zone, day, days: daysLeft(day, zone, now), at: instant(row.due_at) } : null;
    })
    .filter(Boolean)
    .sort((left, right) => (left.days - right.days) || compareStepInstants(left, right))[0];
  if (step && (!own || step.days < daysLeft(own, ownZone, now))) {
    return { kind: "step", label: typeof step.row.label === "string" ? step.row.label : "", dueOn: step.day, missed: step.row.status === "missed", timeZone: step.zone };
  }
  return own ? { kind: "case", label: null, dueOn: own, missed: false, timeZone: ownZone } : null;
}

// Each case with the deadline it runs to first, from the open step deadlines
// read for those cases (rows carry case_id).
export function withNextDeadlines(cases, stepDeadlines, caseDeadlineOf = (item) => item.deadline,
  caseTimeZoneOf = (item) => item.time_zone ?? item.timeZone ?? null, now = new Date()) {
  const byCase = new Map();
  for (const row of Array.isArray(stepDeadlines) ? stepDeadlines : []) {
    if (!row || row.case_id == null) continue;
    const key = String(row.case_id);
    byCase.set(key, [...(byCase.get(key) || []), row]);
  }
  return cases.map((item) => {
    // Keep the source clocks beside the load-time choice: two zones can
    // reach their next day at different instants while this snapshot is cached.
    const candidates = {
      caseDeadline: caseDeadlineOf(item) ?? null,
      caseTimeZone: caseTimeZoneOf(item) ?? null,
      steps: (byCase.get(String(item.id)) || []).filter((row) => OPEN.has(row.status))
        .map(({ id, label, due_at, status, time_zone }) => ({ id, label, due_at, status, time_zone })),
    };
    return { ...item, nextDeadlineCandidates: candidates,
      nextDeadline: caseNextDeadline(candidates.caseDeadline, candidates.steps, { caseTimeZone: candidates.caseTimeZone, now }) };
  });
}

// Older cached/native projections keep their original choice. New projections
// can choose again without a request or a mutation of the saved snapshot.
export function currentNextDeadline(item, now = new Date()) {
  // The phone deliberately clears the procedure choice before ranking a
  // separate statutory window. Cached candidates must respect that override.
  if (item && Object.hasOwn(item, "nextDeadline") && item.nextDeadline === null) return null;
  const candidates = item?.nextDeadlineCandidates;
  return candidates && typeof candidates === "object"
    ? caseNextDeadline(candidates.caseDeadline, candidates.steps, { caseTimeZone: candidates.caseTimeZone, now })
    : item?.nextDeadline ?? null;
}

export function caseDeadlineZones(item) {
  const candidates = item?.nextDeadlineCandidates;
  return [...new Set([
    candidates?.caseTimeZone ?? item?.timeZone ?? item?.time_zone,
    item?.nextDeadline?.timeZone,
    ...(Array.isArray(candidates?.steps) ? candidates.steps.map((row) => row.time_zone) : []),
  ].map((zone) => groupTimeZone(zone)).concat(
    // The clock each filing date is placed on. Without a known one it is past
    // when its day ends on the last clock.
    [item?.ulpDeadline && "ulp", item?.safetyFiling?.date && "safety"].filter(Boolean).map((kind) => filingClock(filingTimeZone(item, kind))),
  ))];
}

// "Nov 8" / "8 nov" for a YYYY-MM-DD day. The website passes { year: true }
// for "Nov 8, 2026" / "8 nov 2026", its one calendar-day style (the output of
// formatCalendarDay in i18n/zonedDates.js, which this catalogue-free module
// cannot import). The phone keeps the short form and names a year
// itself only outside the current one.
export function deadlineDayText(day, lang = "en", { year = false } = {}) {
  if (typeof day !== "string" || !DATE_ONLY.test(day)) return "";
  const date = new Date(`${day}T12:00:00Z`);
  const options = year ? { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" } : { month: "short", day: "numeric", timeZone: "UTC" };
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(localeFor(lang), options).format(date) : "";
}

// The one wording staff and members both read: "Step 1 deadline passed 1 day
// ago (Nov 8)", "case deadline in 3 days (Nov 12)". `tr` is the caller's
// translate function over the caseSignals.deadline.* keys. Any other kind is a
// deadline the server did not name ("deadline in 4 days").
export function caseDeadlinePhrase(tr, { kind, label, days, dueOn }, lang = "en", { year = false } = {}) {
  const name = kind === "step" ? tr("caseSignals.deadline.step", { label: label || tr("caseSignals.deadline.stepFallback") })
    : kind === "case" ? tr("caseSignals.deadline.case") : tr("caseSignals.deadline.unnamed");
  const date = deadlineDayText(dueOn, lang, { year });
  if (!Number.isInteger(days)) return tr("caseSignals.deadline.phraseUndated", { name, date });
  const when = days < 0
    ? tr(days === -1 ? "caseSignals.deadline.passedOne" : "caseSignals.deadline.passed", { count: Math.abs(days) })
    : days === 0 ? tr("caseSignals.deadline.today")
      : tr(days === 1 ? "caseSignals.deadline.inOne" : "caseSignals.deadline.inDays", { count: days });
  return tr("caseSignals.deadline.phrase", { name, when, date });
}

export function sentenceStart(text) {
  return typeof text === "string" && text ? text.charAt(0).toLocaleUpperCase() + text.slice(1) : text;
}

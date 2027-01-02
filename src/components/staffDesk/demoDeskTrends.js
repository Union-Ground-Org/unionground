// The demo's answer to the staff desks' period reads, on
// fictional figures, in the read's own shape (get_<desk>_desk_trends). Values
// under the floor come back null with the reason "small_group" as the server
// sends them, and the Advisor's members covered and
// steward count come back "history_unavailable" before today, as
// the read sends them, so the demo shows every state.
import { zoneDay } from "../../lib/zoneTime.js";

const FLOOR = 25;
const PERIODS = 12;
const ZONE = "America/New_York"; // fixed-zone: the demo organization's group zone.

const pad = (value) => String(value).padStart(2, "0");
const iso = (date) => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;

function localToday(now) {
  const [year, month, day] = zoneDay(now, ZONE).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function periodStart(day, unit) {
  if (unit === "year") return new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
  if (unit === "month") return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1));
  const monday = new Date(day);
  monday.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return monday;
}

function previousStart(start, unit) {
  if (unit === "year") return new Date(Date.UTC(start.getUTCFullYear() - 1, 0, 1));
  if (unit === "month") return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 1));
  const earlier = new Date(start);
  earlier.setUTCDate(start.getUTCDate() - 7);
  return earlier;
}

/** The last `count` periods by unit, oldest first; the last one ends today. */
export function demoPeriods(unit, now = new Date(), count = PERIODS) {
  const today = localToday(now);
  const starts = [periodStart(today, unit)];
  while (starts.length < count) starts.unshift(previousStart(starts[0], unit));
  return starts.map((start, index) => {
    const end = index + 1 < starts.length ? new Date(starts[index + 1].getTime() - 86_400_000) : today;
    return { start: iso(start), end: iso(end) };
  });
}

function series(values, { unit = "count", goodWhen = null, unavailableBefore = 0 } = {}) {
  const history = [];
  const reasons = [];
  values.forEach((value, index) => {
    if (index < unavailableBefore) { history.push(null); reasons.push("history_unavailable"); return; }
    if (value < FLOOR) { history.push(null); reasons.push("small_group"); return; }
    history.push(value); reasons.push(null);
  });
  return { unit, goodWhen, history, reasons };
}

// A rate is shown only when both its counts are (round(100 * resolved /
// (resolved + open))), as the read releases it.
function rate(resolved, open) {
  const history = resolved.history.map((value, index) => (value === null || open.history[index] === null ? null
    : Math.round((100 * value) / (value + open.history[index]))));
  return { unit: "percent", goodWhen: "up", history, reasons: history.map((value) => (value === null ? "small_group" : null)) };
}

// The current period ends on the demo desks' own counts (the Coordinator
// desk's 85 open and 34 due; the Advisor desk's 1,506
// members and 41 stewards), so the tiles agree with the rest of the desk.
const OPEN = [64, 66, 69, 70, 72, 74, 75, 78, 80, 79, 82, 85];
const RESOLVED = [21, 18, 22, 25, 27, 24, 26, 29, 25, 30, 27, 28];
const coordinatorFigures = () => {
  const openCases = series(OPEN, { goodWhen: "down" });
  const resolved = series(RESOLVED, { goodWhen: "up" });
  return {
    openCases,
    dueThisWeek: series([26, 29, 25, 31, 28, 33, 30, 32, 27, 35, 31, 34], { goodWhen: "down" }),
    resolved,
    resolutionRate: rate(resolved, openCases),
  };
};
const advisorFigures = () => {
  const openGrievances = series(OPEN, { goodWhen: "down" });
  const resolvedGrievances = series(RESOLVED, { goodWhen: "up" });
  return {
    // Earlier members-covered and steward counts cannot be proved (an account
    // deletion leaves no record by organization), so only today's is shown.
    membersCovered: series([1412, 1420, 1431, 1438, 1446, 1452, 1461, 1470, 1478, 1489, 1497, 1506], { goodWhen: "up", unavailableBefore: PERIODS - 1 }),
    openGrievances,
    resolvedGrievances,
    stewardCount: series([33, 34, 35, 35, 36, 37, 38, 38, 39, 40, 40, 41], { goodWhen: "up", unavailableBefore: PERIODS - 1 }),
    resolutionRate: rate(resolvedGrievances, openGrievances),
  };
};
const adminFigures = () => ({
  eventsHeld: series([27, 31, 28, 34, 30, 36, 29, 33, 41, 37, 35, 39], { goodWhen: "up" }),
  // Grants are counted from the day each grant began to record what it
  // changed; the read answers History unavailable before that.
  roleGrants: series([26, 29, 25, 32, 27, 30, 28, 35, 31, 27, 33, 29], { unavailableBefore: PERIODS - 1 }),
  adminActions: series([41, 38, 45, 52, 47, 49, 56, 51, 48, 58, 54, 61]),
});

const vpFigures = () => ({
  openCases: series(OPEN, { goodWhen: "down" }),
  resolvedCases: series(RESOLVED, { goodWhen: "up" }),
  votesCast: series([142, 0, 156, 88, 0, 171, 149, 0, 163, 158, 0, 174], { goodWhen: "up" }),
  membersJoined: series([31, 28, 35, 27, 29, 33, 30, 34, 27, 38, 32, 36], { goodWhen: "up" }),
  // An earlier month that lost a record reads History unavailable, as the
  // read sends it.
  membersLeft: series([26, 12, 27, 9, 14, 28, 11, 26, 8, 27, 25, 26], { goodWhen: "down", unavailableBefore: 3 }),
});

/** The demo payload for a desk's period read, by unit. */
export function demoDeskTrends(desk, unit = "month", now = new Date()) {
  let figures;
  switch (desk) {
    case "coordinator": figures = coordinatorFigures(); break;
    case "advisor": figures = advisorFigures(); break;
    case "admin": figures = adminFigures(); break;
    case "vp": figures = vpFigures(); break;
    default: throw new Error(`No demo period read for the ${desk} desk`);
  }
  return { unit, timeZone: ZONE, floor: FLOOR, periods: demoPeriods(unit, now), figures };
}

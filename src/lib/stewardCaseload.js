// Open and overdue cases per steward in the grievance
// coordinator's selected chapter, for the Coordinator desk's caseload panel on
// the website and both phone apps.
//
// The counts are taken only over the active cases the coordinator's own case
// queue read returned (list_coordinator_cases, a security-invoker read under
// member_cases row security), so a restricted case the coordinator cannot see
// is never counted, named or titled here. Cases from other chapters that are
// shared with the coordinator are left out of the chapter's figures. The
// stewards come from that same read and from the staff roster the coordinator
// already reads, so a steward with no open case still shows, at zero.

import { withNextDeadlines } from "./caseNextDeadline.js";
import { UNSET_GROUP_TIME_ZONE, isTimeZone, zoneDay } from "./zoneTime.js";

// "Well above the chapter's average": at least half again the average and at
// least two cases more than it, so a chapter of light caseloads (an average of
// 1, one steward with 2) does not flag anyone.
export const CASELOAD_HIGH_RATIO = 1.5;
export const CASELOAD_HIGH_MARGIN = 2;

export function isWellAboveAverage(open, average) {
  const count = Number(open) || 0;
  return average > 0 && count >= average * CASELOAD_HIGH_RATIO && count - average >= CASELOAD_HIGH_MARGIN;
}

const compareText = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

/**
 * @param {object} input
 * @param {Array<{ id: string, chapterId?: string|null, stewardUserId?: string|null, stewardName?: string|null, overdue?: boolean }>} input.cases
 *   active cases from the coordinator's own queue read
 * @param {Array<{ userId: string, fullName?: string|null, chapterId?: string|null, roles?: string[] }>} [input.stewards]
 *   staff roster rows; only stewards of the chapter are kept
 * @param {string|null} input.chapterId the coordinator's selected chapter
 */
export function summarizeStewardCaseloads({ cases = [], stewards = [], chapterId = null } = {}) {
  const empty = { rows: [], average: 0, total: 0, unassigned: 0, unassignedOverdue: 0, overdue: 0 };
  if (!chapterId) return empty;
  const byId = new Map();
  const add = (userId, name) => {
    let row = byId.get(userId);
    if (!row) {
      row = { userId, name: "", open: 0, overdue: 0, caseIds: [] };
      byId.set(userId, row);
    }
    if (!row.name && typeof name === "string" && name.trim()) row.name = name.trim();
    return row;
  };
  for (const person of Array.isArray(stewards) ? stewards : []) {
    if (!person?.userId || person.chapterId !== chapterId) continue;
    if (Array.isArray(person.roles) && !person.roles.includes("steward")) continue;
    add(person.userId, person.fullName);
  }
  const seen = new Set();
  let total = 0;
  let unassigned = 0;
  let unassignedOverdue = 0;
  let overdue = 0;
  for (const item of Array.isArray(cases) ? cases : []) {
    if (!item?.id || seen.has(item.id) || item.chapterId !== chapterId) continue;
    seen.add(item.id);
    total += 1;
    if (item.overdue) overdue += 1;
    if (!item.stewardUserId) {
      unassigned += 1;
      if (item.overdue) unassignedOverdue += 1;
      continue;
    }
    const row = add(item.stewardUserId, item.stewardName);
    row.open += 1;
    if (item.overdue) row.overdue += 1;
    row.caseIds.push(item.id);
  }
  const people = [...byId.values()];
  const average = people.length ? (total - unassigned) / people.length : 0;
  const rows = people
    .map((row) => ({ ...row, aboveAverage: isWellAboveAverage(row.open, average) }))
    .sort((left, right) => right.open - left.open || right.overdue - left.overdue
      || compareText(left.name.toLowerCase(), right.name.toLowerCase()) || compareText(left.userId, right.userId));
  return { rows, average, total, unassigned, unassignedOverdue, overdue };
}

// The average as people read it: one decimal place, no trailing ".0".
export function caseloadAverageText(average, locale = "en-US") {
  const value = Math.round((Number(average) || 0) * 10) / 10;
  return value.toLocaleString(locale, { maximumFractionDigits: 1 });
}

// Overdue as the website's case queue counts it (memberApi isOverdue): the
// deadline the case runs to first (an open step deadline before the case's own
// deadline, else its own) is a day that has fully passed in the zone it was
// set in, New York's when the row has none. For the phone apps, which read
// the same rows. cases: [{ id, deadline, timeZone }]; stepDeadlines: rows
// with case_id, id, label, due_at, status and time_zone.
export function withCaseloadOverdue(cases, stepDeadlines, now = new Date()) {
  return withNextDeadlines(cases, stepDeadlines, (item) => item.deadline ?? null,
    (item) => item.timeZone ?? null, now).map((item) => {
    const dueOn = item.nextDeadline?.dueOn ?? item.deadline;
    const storedZone = item.nextDeadline?.timeZone ?? item.timeZone;
    const zone = isTimeZone(storedZone) ? storedZone : UNSET_GROUP_TIME_ZONE;
    // As the website queue's isOverdue: only an active case can be overdue; a row without a status is the queue's own.
    const active = item.status == null || item.status === "active";
    return { ...item, overdue: active && Boolean(dueOn) && String(dueOn).slice(0, 10) < zoneDay(now, zone) };
  });
}

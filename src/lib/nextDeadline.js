// The person's nearest open
// deadline they can act on, for Home's countdown card on the website and in
// the phone apps. Sources are deadlines the person already sees: a case step
// deadline on a case they can open, an open vote they have not cast, an open
// survey they have not answered, and their next unpaid dues date where the
// organization runs dues. No deadline is invented. A case or dues deadline is
// a civil date and never gets a cutoff time its service did not return; a
// vote or survey closes at an instant.
import { groupTimeZone, zoneDay } from "./zoneTime.js";

const MS_PER_DAY = 86_400_000;
const MS_PER_MINUTE = 60_000;

/**
 * @typedef {{ kind: "case" | "dues", item: any, dueOn: string, timeZone: string, days: number, missed: boolean, order: number }} CaseDeadline
 * @typedef {{ kind: "ballot" | "survey", item: any, closesAt: string, msLeft: number, missed: false, order: number }} BallotDeadline
 */

/**
 * @param {{ cases?: any[], ballots?: any[], surveys?: any[], dues?: { dueOn: string, timeZone?: string } | null, now: number }} input
 * @returns {CaseDeadline | BallotDeadline | null}
 */
export function nextDeadline({ cases = [], ballots = [], surveys = [], dues = null, now }) {
  /** @type {Array<CaseDeadline | BallotDeadline>} */
  const candidates = [];
  /** @param {"case" | "dues"} kind @param {any} item @param {unknown} raw @param {unknown} zone @param {boolean} flaggedMissed */
  const civil = (kind, item, raw, zone, flaggedMissed) => {
    const dueOn = typeof raw === "string" ? raw.slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) return;
    const timeZone = groupTimeZone(zone);
    const days = Math.round((Date.parse(dueOn) - Date.parse(zoneDay(now, timeZone))) / MS_PER_DAY);
    if (!Number.isFinite(days)) return;
    candidates.push({ kind, item, dueOn, timeZone, days, missed: flaggedMissed || days < 0, order: Date.parse(dueOn) + MS_PER_DAY });
  };
  /** @param {"ballot" | "survey"} kind @param {any} item */
  const closing = (kind, item) => {
    if (!item || item.closed || item.participated || item.receiptCode) return;
    const closes = Date.parse(item.closesAt);
    if (!Number.isFinite(closes) || closes <= now) return;
    candidates.push({ kind, item, closesAt: item.closesAt, msLeft: closes - now, missed: false, order: closes });
  };
  for (const item of cases) {
    civil("case", item, item?.nextDeadline?.dueOn ?? item?.deadlineValue, item?.nextDeadline?.timeZone ?? item?.timeZone, item?.nextDeadline?.missed === true);
  }
  for (const item of ballots) closing("ballot", item);
  for (const item of surveys) closing("survey", item);
  if (dues) civil("dues", dues, dues.dueOn, dues.timeZone, false);
  // The first deadline still ahead; when every one has passed, the one missed most recently.
  const ahead = candidates.filter((entry) => !entry.missed).sort((a, b) => a.order - b.order);
  if (ahead.length) return ahead[0];
  return candidates.filter((entry) => entry.missed).sort((a, b) => b.order - a.order)[0] ?? null;
}

/**
 * Hours and minutes left when a vote or survey closes within a day; null otherwise.
 * @param {CaseDeadline | BallotDeadline | null} entry
 * @returns {{ hours: number, minutes: number } | null}
 */
export function hoursAndMinutesLeft(entry) {
  if (!entry || !("msLeft" in entry) || entry.msLeft >= MS_PER_DAY) return null;
  const minutes = Math.max(0, Math.floor(entry.msLeft / MS_PER_MINUTE));
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

/**
 * Whole days left (a vote or survey counts the days until it closes).
 * @param {CaseDeadline | BallotDeadline} entry
 * @returns {number}
 */
export function daysLeft(entry) {
  return "days" in entry ? entry.days : Math.floor(entry.msLeft / MS_PER_DAY);
}

/**
 * "late" past due, "soon" within a day, otherwise null.
 * @param {CaseDeadline | BallotDeadline} entry
 * @returns {"late" | "soon" | null}
 */
export function deadlineStatus(entry) {
  if (entry.missed) return "late";
  if ("days" in entry ? entry.days === 0 : entry.msLeft < MS_PER_DAY) return "soon";
  return null;
}

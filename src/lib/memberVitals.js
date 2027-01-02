// The member Home's Vitals
// hero counts, shared by the website and the phone apps. Three rings around
// the points balance: meetings attended and votes cast this quarter, and open
// surveys answered. The quarter is on the Eastern calendar, the period the
// quarterly check-in survey already uses (periodKey "2026-Q4").
// Every count comes from rows the person already sees; nothing is invented.
// A source that could not be read is null, so its ring says so instead of
// showing a zero.
import { zoneDay, zoneMidnight } from "./zoneTime.js";

const VITALS_ZONE = "America/New_York"; // fixed-zone: the quarter is Eastern by the owner's window ruling, not the chapter's zone

/**
 * The Eastern calendar quarter an instant falls in, as "YYYY-Qn"; null when
 * the value is not a readable instant.
 * @param {string | number | Date | null | undefined} value
 * @returns {string | null}
 */
export function vitalsQuarter(value) {
  if (value === null || value === undefined || value === "") return null;
  const day = zoneDay(value, VITALS_ZONE);
  const match = typeof day === "string" ? /^(\d{4})-(\d{2})-\d{2}$/.exec(day) : null;
  if (!match) return null;
  return `${match[1]}-Q${Math.floor((Number(match[2]) - 1) / 3) + 1}`;
}

/**
 * When this Eastern quarter began, as an ISO instant, for reads bounded to it.
 * @param {number} now
 * @returns {string | null}
 */
export function vitalsQuarterStart(now) {
  const quarter = vitalsQuarter(now);
  if (!quarter) return null;
  const [year, part] = quarter.split("-Q").map(Number);
  const month = String((part - 1) * 3 + 1).padStart(2, "0");
  const start = zoneMidnight(`${year}-${month}-01`, VITALS_ZONE);
  return start === null ? null : new Date(start).toISOString();
}

/**
 * @typedef {{ done: number, total: number }} VitalsCount
 */

/**
 * Meetings attended this quarter: past meetings that offered check-in, not
 * cancelled, held this quarter; attended means the person checked in.
 * @param {ReadonlyArray<{ id: string, eventKind?: string | null, startsAt?: string | null, cancelledAt?: string | null, checkInOffered?: boolean, checkedIn?: boolean }> | null} events
 * @param {number} now
 * @returns {VitalsCount | null}
 */
export function meetingsVitals(events, now) {
  if (!Array.isArray(events)) return null;
  const quarter = vitalsQuarter(now);
  const held = events.filter((event) => event && event.eventKind === "meeting" && !event.cancelledAt
    && event.checkInOffered === true && typeof event.startsAt === "string"
    && Date.parse(event.startsAt) <= now && vitalsQuarter(event.startsAt) === quarter);
  return { done: held.filter((event) => event.checkedIn === true).length, total: held.length };
}

/**
 * Votes cast this quarter: ballots closing this quarter, or still open;
 * cast means the person's participation is recorded.
 * @param {ReadonlyArray<{ id: string, closesAt?: string | null, closed?: boolean, participated?: boolean }> | null} ballots
 * @param {number} now
 * @returns {VitalsCount | null}
 */
export function votesVitals(ballots, now) {
  if (!Array.isArray(ballots)) return null;
  const quarter = vitalsQuarter(now);
  const counted = ballots.filter((ballot) => ballot && (vitalsQuarter(ballot.closesAt) === quarter
    || (!ballot.closed && typeof ballot.closesAt === "string" && Date.parse(ballot.closesAt) > now)));
  return { done: counted.filter((ballot) => ballot.participated === true).length, total: counted.length };
}

/**
 * Open surveys answered: the surveys open to the person now (no close date, or
 * closing later); answered means the person's answer is recorded. Members can
 * read only open surveys, so a survey that closed earlier this quarter is not
 * in any source the person sees, and this ring says "open" rather than
 * claiming the quarter.
 * @param {ReadonlyArray<{ id: string, closesAt?: string | null, closed?: boolean, answered?: boolean }> | null} surveys
 * @param {number} now
 * @returns {VitalsCount | null}
 */
export function surveysVitals(surveys, now) {
  if (!Array.isArray(surveys)) return null;
  const counted = surveys.filter((survey) => survey && !survey.closed
    && (!survey.closesAt || Date.parse(survey.closesAt) > now));
  return { done: counted.filter((survey) => survey.answered === true).length, total: counted.length };
}

/**
 * The share of a ring drawn, 0 to 100; an empty period draws nothing.
 * @param {VitalsCount | null} count
 * @returns {number}
 */
export function vitalsPercent(count) {
  if (!count || count.total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((count.done / count.total) * 100)));
}

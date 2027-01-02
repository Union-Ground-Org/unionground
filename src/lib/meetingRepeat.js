import { EVENT_FORM_LIMITS } from "./eventFormLimits.js";
import { dateTimeFormatCore } from "./i18n/format.js";
import { isTimeZone, wallClockMillis, zoneWallClockInstant } from "./zoneTime.js";

export const MEETING_WEEK_INTERVAL = { min: 1, max: 52, rule: "admin.eventRepeatRule" };

/** @typedef {{ occurrences?: string | number | null, repeatFrequency?: string, repeatInterval?: string | number, repeatThrough?: string | null }} MeetingRepeatFields */
/** @typedef {"occurrences" | "repeatFrequency" | "repeatInterval" | "repeatThrough" | "repeatThroughBeforeStart" | "repeatThroughOverLimit"} MeetingRepeatProblem */

/** @param {string | number | null} value @param {{ min: number, max: number }} limits */
function wholeNumberInRange(value, { min, max }) {
  return /^\d+$/u.test(String(value)) && Number(value) >= min && Number(value) <= max;
}

/** @param {MeetingRepeatFields} fields */
function repeatRuleProblem({ occurrences = 1, repeatFrequency = "monthly", repeatInterval = 1, repeatThrough }) {
  if (repeatThrough == null && !wholeNumberInRange(occurrences, EVENT_FORM_LIMITS.occurrences)) return "occurrences";
  if (!["monthly", "weekly", "monthly_nth_weekday"].includes(repeatFrequency)) return "repeatFrequency";
  if (repeatFrequency === "weekly" ? !wholeNumberInRange(repeatInterval, MEETING_WEEK_INTERVAL) : Number(repeatInterval) !== 1) return "repeatInterval";
  if (repeatThrough != null) {
    const through = new Date(`${repeatThrough}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(repeatThrough) || repeatThrough.startsWith("0000-")
      || !Number.isFinite(through.getTime()) || through.toISOString().slice(0, 10) !== repeatThrough) return "repeatThrough"; // utc-day: check the literal calendar date
  }
  return null;
}

/**
 * @param {MeetingRepeatFields} fields
 * @returns {{ p_occurrences: number | null, p_repeat_frequency?: "weekly" | "monthly_nth_weekday", p_repeat_interval?: number, p_repeat_through?: string }}
 */
export function meetingRepeatRpcArgs({ occurrences = 1, repeatFrequency = "monthly", repeatInterval = 1, repeatThrough }) {
  return {
    p_occurrences: repeatThrough == null ? Number(occurrences ?? 1) : null,
    ...(repeatFrequency === "weekly" || repeatFrequency === "monthly_nth_weekday"
      ? { p_repeat_frequency: repeatFrequency, p_repeat_interval: Number(repeatInterval) } : {}),
    ...(repeatThrough == null ? {} : { p_repeat_through: repeatThrough }),
  };
}

/**
 * Expand the same local calendar candidates as private.member_event_repeat_starts.
 * @param {Date | string | null | undefined} startsAt
 * @param {MeetingRepeatFields} rule
 * @param {string | undefined} zone
 * @returns {{ problem: MeetingRepeatProblem | null, starts: Date[] }}
 */
export function meetingRepeatSchedule(startsAt, rule, zone) {
  const problem = repeatRuleProblem(rule);
  const start = new Date(startsAt ?? "");
  if (problem || !Number.isFinite(start.getTime()) || !zone || !isTimeZone(zone)) return { problem, starts: [] };

  const through = rule.repeatThrough;
  const count = through == null ? Number(rule.occurrences ?? 1) : EVENT_FORM_LIMITS.occurrences.max + 1;
  const anchor = new Date(wallClockMillis(start.getTime(), zone));
  const throughWall = through == null ? Infinity : Date.parse(`${through}T23:59:59.999Z`); // utc-day: compare local calendar dates in UTC surrogate arithmetic
  if (anchor.getTime() > throughWall) return { problem: "repeatThroughBeforeStart", starts: [] };
  const starts = [start];
  for (let offset = 1; starts.length < count; offset += 1) {
    const day = new Date(anchor);
    if (rule.repeatFrequency === "weekly") {
      day.setUTCDate(anchor.getUTCDate() + 7 * offset * Number(rule.repeatInterval ?? 1));
    } else if (rule.repeatFrequency === "monthly_nth_weekday") {
      day.setUTCMonth(anchor.getUTCMonth() + offset, 1);
      if (day.getTime() > throughWall) break;
      const month = day.getUTCMonth();
      day.setUTCDate(1 + (7 + anchor.getUTCDay() - day.getUTCDay()) % 7 + 7 * Math.floor((anchor.getUTCDate() - 1) / 7));
      if (day.getUTCMonth() !== month) continue;
    } else {
      // A short month clamps only that occurrence.
      day.setUTCMonth(anchor.getUTCMonth() + offset + 1, 0);
      day.setUTCDate(Math.min(anchor.getUTCDate(), day.getUTCDate()));
    }
    if (day.getTime() > throughWall) break;
    if (starts.length === EVENT_FORM_LIMITS.occurrences.max) return { problem: "repeatThroughOverLimit", starts: [] };
    starts.push(zoneWallClockInstant(day.getTime(), zone));
  }
  return { problem: null, starts };
}

/** @param {MeetingRepeatFields} rule @param {Date | string | null} [startsAt] @param {string} [zone] */
export function meetingRepeatProblem(rule, startsAt, zone) {
  return meetingRepeatSchedule(startsAt, rule, zone).problem;
}

/**
 * @param {Date | string | null | undefined} startsAt
 * @param {MeetingRepeatFields} rule
 * @param {string} zone
 * @param {string} lang
 * @param {boolean} [includeTimes]
 */
export function meetingRepeatDates(startsAt, rule, zone, lang, includeTimes = false) {
  const { starts } = meetingRepeatSchedule(startsAt, rule, zone);
  if (starts.length < 2 || starts.some((date) => !Number.isFinite(date.getTime()))) return null;
  const formatter = dateTimeFormatCore(lang, {
    timeZone: zone,
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
    // The web preview names the common zone before listing the individual starts.
    ...(includeTimes ? { hour: "numeric", minute: "2-digit" } : {}), // zone-labelled
  });
  return starts.map((date) => formatter.format(date)).join(" · ");
}

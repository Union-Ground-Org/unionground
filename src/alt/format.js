// Relative and clock formatting for the alternate shell. The design's `fmt`
// module wrote English only and assumed Eastern wall-clock timestamps; here
// the words come from the altShell catalogue (English and Spanish) and the
// instants are real dates, formatted in the member's locale and group zone.
import { localeFor } from "../lib/i18n.js";
import { regionalDateTimeFormat } from "../lib/regionalFormats.js";
import { isTimeZone, zoneLabel } from "../lib/zoneTime.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (value == null || value === "") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function startOfDay(date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

export function calendarDaysBetween(later, earlier) {
  return Math.round((startOfDay(later) - startOfDay(earlier)) / DAY);
}

// "just now", "3 hours ago", "yesterday", "in 4 days": the design's fmt.ago /
// fmt.until, with every word translated.
export function relativeTime(value, t, now = new Date()) {
  const date = toDate(value);
  if (!date) return "";
  const diff = now - date;
  if (diff < 0) return relativeFuture(date, t, now);
  if (diff < MINUTE) return t("altShell.justNow");
  if (diff < HOUR) return t("altShell.minutesAgo", { count: Math.floor(diff / MINUTE) });
  const days = calendarDaysBetween(now, date);
  if (days === 0) return t("altShell.hoursAgo", { count: Math.max(1, Math.floor(diff / HOUR)) });
  if (days === 1) return t("altShell.yesterday");
  if (days < 14) return t("altShell.daysAgo", { count: days });
  if (days < 62) return t("altShell.weeksAgo", { count: Math.floor(days / 7) });
  if (days < 365) return t("altShell.monthsAgo", { count: Math.floor(days / 30.4) });
  return t("altShell.overYearAgo");
}

function relativeFuture(date, t, now) {
  const diff = date - now;
  if (diff < HOUR) return t("altShell.inMinutes", { count: Math.max(1, Math.round(diff / MINUTE)) });
  const days = calendarDaysBetween(date, now);
  if (days === 0) return t("altShell.inHours", { count: Math.max(1, Math.round(diff / HOUR)) });
  if (days === 1) return t("altShell.tomorrow");
  if (days < 14) return t("altShell.inDays", { count: days });
  return t("altShell.inWeeks", { count: Math.round(days / 7) });
}

// A day is the reader's group-clock day when the caller gives a zone
// this engine knows, never the device's: a record or notice at 11 PM Eastern
// keeps its Eastern day on a Pacific or UTC device. A missing or unknown zone
// gives the device's day, as before the group clock.
export function usableZone(timeZone) {
  return isTimeZone(timeZone) ? timeZone : undefined;
}

// The reader's zone for day labels: their own clock when it is set for this
// chapter, else the chapter's zone, else the organization's, as
// homeViewerTimeZone resolves it. Null until the zones arrive or when the
// resolved zone is unknown, so callers keep the device's day rather than the
// Eastern or UTC stand-ins that groupTimeZone answers for those cases.
export function readerDayZone(zones, chapterId) {
  if (!zones?.released) return null;
  const memberClock = zones.memberClock;
  const zone = memberClock && memberClock.chapterId === chapterId
    ? memberClock.timeZone
    : zones.chapters?.find((row) => row.chapterId === chapterId)?.timeZone ?? zones.organization?.timeZone;
  return usableZone(zone) ?? null;
}

export function formatDay(value, lang, { year = false, timeZone } = {}) {
  const date = toDate(value);
  if (!date) return "";
  const zone = usableZone(timeZone);
  return date.toLocaleDateString(localeFor(lang), { month: "long", day: "numeric", ...(year ? { year: "numeric" } : {}), ...(zone ? { timeZone: zone } : {}) });
}

export function formatShortDay(value, lang, timeZone) {
  const date = toDate(value);
  if (!date) return "";
  const zone = usableZone(timeZone);
  return date.toLocaleDateString(localeFor(lang), { month: "short", day: "numeric", ...(zone ? { timeZone: zone } : {}) });
}

export function formatClock(value, lang, timeZone, regionalFormats) {
  const date = toDate(value);
  if (!date) return "";
  const clock = regionalDateTimeFormat(lang, { timeZone, hour: "numeric", minute: "2-digit" }, regionalFormats).format(date); // zone-labelled
  return `${clock} ${zoneLabel(date, timeZone)}`;
}

export function formatNumber(value, lang) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return number.toLocaleString(localeFor(lang));
}

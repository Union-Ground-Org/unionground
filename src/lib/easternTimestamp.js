import { EASTERN_TIME_ZONE } from "./easternTime.js";
import { dateTimeFormat } from "./i18n.js";
import { groupTimeZone, UNSET_GROUP_TIME_ZONE, zoneDay, zoneLabel } from "./zoneTime.js";

const DATE_OPTIONS = { timeZone: EASTERN_TIME_ZONE, month: "short", day: "numeric", year: "numeric" };
const CLOCK_OPTIONS = { hour: "numeric", minute: "2-digit" }; // zone-labelled: the result appends the zone
const ZONE_LABEL = "ET"; // fixed-zone: this formatter serves the existing Eastern-only displays

function timestampFormatter(lang, weekday, timeZone = DATE_OPTIONS.timeZone) {
  return dateTimeFormat(lang, { ...DATE_OPTIONS, timeZone, weekday, ...CLOCK_OPTIONS });
}

// Activity is always an absolute Eastern instant, independent of the
// device zone. Intl applies New York's standard/daylight offset for the date.
export function formatEasternTimestamp(value, lang, { daylightName = false, weekday } = {}) {
  const date = new Date(value || "");
  if (Number.isNaN(date.getTime())) return null;
  // Keep EST/EDT explicit in either app language; Spanish CLDR otherwise
  // substitutes a numeric GMT offset for New York's short zone name.
  const zone = daylightName ? zoneLabel(date, DATE_OPTIONS.timeZone) : ZONE_LABEL;
  return {
    dateTime: date.toISOString(),
    text: `${timestampFormatter(lang, weekday).format(date)} ${zone}`,
  };
}

// The same line on a group's own clock: New York's keeps its "ET", as
// every such line reads while group zones are held; another names its own zone.
export function formatGroupTimestamp(value, lang, timeZone, { weekday } = {}) {
  const zone = groupTimeZone(timeZone);
  if (zone === UNSET_GROUP_TIME_ZONE) return formatEasternTimestamp(value, lang, { weekday }); // fixed-zone: the unset zone's own line, unchanged
  const date = new Date(value || "");
  if (Number.isNaN(date.getTime())) return null;
  return { dateTime: date.toISOString(), text: `${timestampFormatter(lang, weekday, zone).format(date)} ${zoneLabel(date, zone)}` };
}

export function formatGroupTimestampRange(startValue, endValue, lang, timeZone, itemTimeZone) {
  const range = formatRangeInZone(startValue, endValue, lang, groupTimeZone(timeZone));
  if (!itemTimeZone) return range;
  const itemRange = formatRangeInZone(startValue, endValue, lang, groupTimeZone(itemTimeZone));
  return range === itemRange ? range : [range, itemRange].filter(Boolean).join(" · ");
}

function formatRangeInZone(startValue, endValue, lang, timeZone, label) {
  const start = new Date(startValue || "");
  const end = new Date(endValue || "");
  const startOffset = zoneLabel(start, timeZone);
  const endOffset = zoneLabel(end, timeZone);
  if (!startOffset && !endOffset) return "";

  const formatter = timestampFormatter(lang, "short", timeZone);
  const sharedLabel = label ?? (startOffset || endOffset);
  if (!startOffset || !endOffset) {
    return `${formatter.format(startOffset ? start : end)} ${sharedLabel}`;
  }
  const sameOffset = startOffset === endOffset;
  if (zoneDay(start, timeZone) !== zoneDay(end, timeZone) || start > end) {
    const from = `${formatter.format(start)} ${sameOffset ? sharedLabel : startOffset}`;
    const to = `${formatter.format(end)} ${sameOffset ? sharedLabel : endOffset}`;
    return `${from} – ${to}`;
  }
  if (sameOffset && typeof formatter.formatRange === "function") {
    return `${formatter.formatRange(start, end)} ${sharedLabel}`;
  }

  const date = dateTimeFormat(lang, { ...DATE_OPTIONS, timeZone, weekday: "short" }).format(start);
  const clock = dateTimeFormat(lang, { timeZone, ...CLOCK_OPTIONS });
  if (!sameOffset) {
    return `${date}, ${clock.format(start)} ${startOffset} – ${clock.format(end)} ${endOffset}`;
  }

  // Safari 14.0 and Firefox 78 have no formatRange. Assemble its same-day
  // form from the locale's clock parts, including its own day-period text.
  const fromParts = clock.formatToParts(start);
  const toParts = clock.formatToParts(end);
  const readClock = (parts) => parts.map(({ value }) => value).join("");
  const from = readClock(fromParts);
  const to = readClock(toParts);
  if (from === to) return `${date}, ${to} ${sharedLabel}`;
  const fromPeriod = fromParts.find(({ type }) => type === "dayPeriod")?.value;
  const toPeriod = toParts.find(({ type }) => type === "dayPeriod")?.value;
  const firstClock = fromPeriod === toPeriod
    ? readClock(fromParts.filter(({ type }) => type !== "dayPeriod")).trimEnd()
    : from;
  return `${date}, ${firstClock}\u2009–\u2009${to} ${sharedLabel}`;
}

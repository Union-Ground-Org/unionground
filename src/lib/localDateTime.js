// A `datetime-local` field carries a wall-clock time with no zone. It is read on
// the clock of the group the time is for, never the browser's.

// An instant cut to the whole minute a `datetime-local` field can show, so a
// stored time and the same time left alone in a form are one value.
export function minuteInstant(value) {
  const at = new Date(value).getTime();
  return Number.isFinite(at) ? new Date(Math.floor(at / 60_000) * 60_000).toISOString() : "";
}

// Named so a raw Intl.DateTimeFormat call site does not inline hour options
// (the 12-hour clock guard in tests/i18n-coverage.test.jsx). `h23` is the
// conversion cycle, not a displayed clock.
const TWENTY_FOUR_HOUR_CYCLE = "h23";
const NAMED_ZONE_WALL_CLOCK = Object.freeze({
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: TWENTY_FOUR_HOUR_CYCLE,
});
const DATETIME_LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function civilDate(year, month, day, hour, minute, second) {
  const date = new Date(0);
  // Date.UTC treats years below 100 as 1900-based; keep the actual civil year.
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date;
}

// One formatter per zone: an unknown zone throws when it is built and is
// never kept.
const wallClockFormats = new Map();
function wallClockFormat(timeZone) {
  let format = wallClockFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { ...NAMED_ZONE_WALL_CLOCK, timeZone });
    wallClockFormats.set(timeZone, format);
  }
  return format;
}

// The wall clock a zone shows at an instant, as the milliseconds of that
// clock read as if it were UTC; minus the instant, it is the zone's offset.
export function wallClockMillis(instant, timeZone) {
  const bag = {};
  for (const part of wallClockFormat(timeZone).formatToParts(new Date(instant))) {
    if (part.type !== "literal") bag[part.type] = Number(part.value);
  }
  return civilDate(bag.year, bag.month, bag.day, bag.hour % 24, bag.minute, bag.second).getTime();
}

// The `datetime-local` value for an instant as a named zone's wall clock
// shows it, so a field reads in the same zone a list beside it shows. Empty for an unreadable instant or an unknown zone.
export function zonedDateTimeInputValue(value, timeZone) {
  const at = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (Number.isNaN(at) || !timeZone) return "";
  try {
    return new Date(wallClockMillis(at, timeZone)).toISOString().slice(0, 16);
  } catch { // swallow-ok: an unknown zone has no wall clock, so the field gets no minimum
    return "";
  }
}

// The offsets a zone can have around a wall time: those in force at half-day
// steps two days either side of it, which spans any daylight or other change.
const OFFSET_PROBE_STEP = 12 * 3_600_000;
const OFFSET_PROBES = [-4, -3, -2, -1, 0, 1, 2, 3, 4];

// Reads a `datetime-local` value as wall time in a named IANA zone instead of
// the browser's zone. Returns null for invalid components, nonexistent wall
// time (a time a daylight change skips) or an unknown zone, so callers can
// refuse the submit. A wall time that comes twice (a time a change repeats)
// is the later instant by default, as Postgres reads it.
// Platform publishing can opt into its established earlier expiry.
export function zonedDateTimeInputToIso(value, timeZone, { repeatedTime = "later" } = {}) {
  if (!value || !timeZone) return null;
  const match = DATETIME_LOCAL.exec(String(value).trim());
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => Number(part || 0));
  const date = civilDate(year, month, day, hour, minute, second);
  if (year === 0 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day || date.getUTCHours() !== hour
    || date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second) return null;
  const requested = date.getTime();
  try {
    let resolved = null;
    for (const step of OFFSET_PROBES) {
      const probe = requested + step * OFFSET_PROBE_STEP;
      const instant = requested - (wallClockMillis(probe, timeZone) - probe);
      const preferred = resolved === null || (repeatedTime === "earlier" ? instant < resolved : instant > resolved);
      if (preferred && wallClockMillis(instant, timeZone) === requested) resolved = instant;
    }
    return resolved === null ? null : new Date(resolved).toISOString();
  } catch {
    return null;
  }
}

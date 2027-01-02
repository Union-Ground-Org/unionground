// The demo's dates are written around one day, August 24, 2026 (the seed
// profile's anchorDate). Where the demo is loaded they move to today, all by
// the same number of whole days, so nothing that should be open has gone by.
// Unit tests read the data as written and need no clock.
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHORT = MONTHS.map((name) => name.slice(0, 3));
const ISO = /^(\d{4}-\d{2}-\d{2})(T.*)?$/;
const QUARTER = /\b(\d{4})-?Q([1-4])\b/g;
// "Jul 6", "Thu, Jul 30", "Mon, Aug 31 \u00b7 7:59 PM", "December 20". The year, where one is written, follows.
const LABEL = new RegExp(`\\b(?:(${WEEKDAYS.join("|")}), )?(${[...MONTHS, ...SHORT].join("|")}) (\\d{1,2})(?!\\d)(, (\\d{4}))?`, "g");
// A month alone ("in August"). March and May are also plain words.
const MONTH = new RegExp(`\\b(${MONTHS.filter((name) => name !== "March" && name !== "May").join("|")})\\b(?! \\d)`, "g");

/** Whole days from the written day to `now`, by the reader's own calendar. */
export function demoShiftDays(anchorDate, now = new Date()) {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today - Date.parse(`${anchorDate.slice(0, 10)}T00:00:00Z`)) / DAY_MS);
}

export function shiftDemoDay(day, days) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10); // utc-day: a written calendar day, no clock
}

function shiftText(text, days, anchor) {
  const iso = ISO.exec(text);
  if (iso) return `${shiftDemoDay(iso[1], days)}${iso[2] ?? ""}`;
  const anchorYear = Number(anchor.slice(0, 4));
  const to = shiftDemoDay(anchor.slice(0, 10), days);
  const months = (Number(to.slice(0, 4)) - anchorYear) * 12 + Number(to.slice(5, 7)) - Number(anchor.slice(5, 7));
  const quarterOf = (day) => Number(day.slice(0, 4)) * 4 + Math.floor((Number(day.slice(5, 7)) - 1) / 3);
  const quarters = quarterOf(to) - quarterOf(anchor);
  return text
    .replace(LABEL, (found, weekday, month, day, withYear, year) => {
      const index = MONTHS.includes(month) ? MONTHS.indexOf(month) : SHORT.indexOf(month);
      const moved = new Date(Date.UTC(Number(year ?? anchorYear), index, Number(day)) + days * DAY_MS);
      const name = (MONTHS.includes(month) && month.length > 3 ? MONTHS : SHORT)[moved.getUTCMonth()];
      return `${weekday ? `${WEEKDAYS[moved.getUTCDay()]}, ` : ""}${name}\u0000 ${moved.getUTCDate()}${withYear ? `, ${moved.getUTCFullYear()}` : ""}`;
    })
    .replace(MONTH, (name, found, at, whole) => (whole[at + name.length] === "\u0000" ? name : MONTHS[(((MONTHS.indexOf(name) + months) % 12) + 12) % 12]))
    .replace(QUARTER, (found, year, quarter) => {
      const moved = Number(year) * 4 + Number(quarter) - 1 + quarters;
      return found.replace(/\d{4}/, String(Math.floor(moved / 4))).replace(/Q\d/, `Q${(moved % 4) + 1}`);
    })
    .replaceAll("\u0000", "");
}

/** A copy of `data` with every written date moved by `days`. `keep` holds the
 * dates that already count from today; the words beside one stay with it. */
export function shiftDemoDates(data, days, anchor, keep = new Set()) {
  const walk = (value, dated = false) => {
    if (typeof value === "string") return dated || keep.has(value) ? value : shiftText(value, days, anchor);
    if (Array.isArray(value)) return value.map((item) => walk(item));
    if (value === null || typeof value !== "object") return value;
    // An event counted from today carries its own "Mon, Jan 11" label.
    const own = keep.has(value.startsAt);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item, own && /label$/i.test(key))]));
  };
  return walk(data);
}

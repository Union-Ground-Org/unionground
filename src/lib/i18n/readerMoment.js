import { dateTimeFormatCore } from "./format.js";
import { formatGroupMoment } from "./zonedDates.js";
import { groupTimeZone } from "../zoneTime.js";

// An item of a group (a vote, an event, a survey) for one reader: the
// moment on the reader's clock and, when the item's group works on another one,
// that group's time beside it. `itemZone` null is a group that is not known.
// Apart from zonedDates.js, which the phone apps bundle.
export function formatReaderMoment(value, lang, viewerZone, itemZone, regionalFormats) {
  return readOnBothClocks((zone) => formatGroupMoment(value, lang, zone, regionalFormats), viewerZone, itemZone);
}

// The same for a sentence of several moments, such as a range: the whole of it
// once for each clock, so no half of it is read on the other one.
export function readOnBothClocks(sentenceOn, viewerZone, itemZone) {
  const own = sentenceOn(viewerZone);
  const group = itemZone ? sentenceOn(itemZone) : own;
  return group === own ? own : `${own} · ${group}`;
}

// The day of a moment, where a line has room for the day only ("Jul 23"). It is
// drawn with the screen, never kept from the load, when no zone was known yet.
// Until group zones are released such a day follows the browser; afterwards it
// is the day on `zone`, the clock the rest of the screen reads on.
export const DAY_WITH_YEAR = Object.freeze({ year: "numeric", month: "short", day: "numeric" });
export function formatReaderDay(value, lang, zones, zone, options = { month: "short", day: "numeric" }) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return dateTimeFormatCore(lang, zones?.released ? { ...options, timeZone: groupTimeZone(zone) } : options).format(date);
}

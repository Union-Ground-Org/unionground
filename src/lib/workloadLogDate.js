import { dateTimeFormatCore } from "./i18n/format.js";
import { groupTimeZone } from "./zoneTime.js";

// Both web views label the submission instant in its group's zone. A
// retained log without a readable stamp keeps the label it arrived with.
export function workloadLogDate(entry, lang, weekday, { year } = {}) {
  const stamp = new Date(entry.createdAt || "");
  if (Number.isNaN(stamp.getTime())) return entry.dateLabel || "";
  return dateTimeFormatCore(lang, {
    weekday, month: "short", day: "numeric", year, timeZone: groupTimeZone(entry),
  }).format(stamp);
}

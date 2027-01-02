import { formatZoneInstant, isTimeZone } from "./zoneTime.js";

// Both clients display only the released band, never an exact count or
// comparison. A bridge can cross a daylight change: label each end separately.
export function adjustedWorkloadPeriod(report, lang) {
  const period = report?.adjusted;
  if (period?.comparable !== false || !["25-49", "50-99", "100+"].includes(period.submittersBand)
    || !isTimeZone(period.timeZone) || !(Date.parse(period.startsAt) < Date.parse(period.endsAt))) return null;
  const start = formatZoneInstant(period.startsAt, lang, period.timeZone);
  const end = formatZoneInstant(period.endsAt, lang, period.timeZone);
  return start && end ? { start, end, band: period.submittersBand } : null;
}

import { zonedDateTimeInputToIso } from "./localDateTime.js";
import { zoneForGroup, zonePlaceLabel } from "./groupTimeZoneModel.js";
import { groupTimeZone, isTimeZone } from "./zoneTime.js";

// Resolves the chapter's own time zone for entering grievance/casework wall
// times (deadlines, reminders, alerts, contacts, observations, retaliation
// reports and bargaining schedules):
// - Released group zones: the chapter's delivered zone (or organization zone).
// - Held switch (confirmed read): UNSET_GROUP_TIME_ZONE (via zoneForGroup).
// - No provider (fixture demo or standalone test): the record's stored zone if
// valid, else UNSET_GROUP_TIME_ZONE.
// - Provider still reading or read failed before release: null (never guess).
export function resolveCaseworkChapterZone(groupClock, chapterId, fallbackZone = null) {
  const zones = groupClock?.zones;
  if (zones?.released === true) return zoneForGroup(zones, { chapterId });
  if (!groupClock) return isTimeZone(fallbackZone) ? groupTimeZone(fallbackZone) : zoneForGroup(zones, { chapterId });
  if (groupClock.ready === false || groupClock.readFailed === true) return null;
  return zoneForGroup(zones, { chapterId });
}

export function zonedFieldHelp(zone, lang, t) {
  const place = zone ? zonePlaceLabel(zone, lang) : "";
  return place ? t("inbox.remindPicker.timeZone", { zone: place }) : "";
}

// Parses a `datetime-local` wall-clock string in the chapter's time zone,
// never the browser's local clock. Empty optional values resolve to null;
// non-empty values (or required values) return an error key when the chapter
// zone is unavailable (starting a clock retry if the previous read failed) or
// the wall time does not exist (for example, skipped by a daylight-saving jump).
export function parseChapterDateTimeInput(raw, zone, { required = false, groupClock = null } = {}) {
  const text = String(raw ?? "").trim();
  if (!text) return required ? { ok: false, errorKey: "inbox.scheduleTimeInvalid", iso: null } : { ok: true, errorKey: null, iso: null };
  if (!zone) {
    if (groupClock?.readFailed) groupClock.retry?.();
    return { ok: false, errorKey: "casework.clockUnavailable", iso: null };
  }
  const iso = zonedDateTimeInputToIso(text, zone);
  if (!iso) return { ok: false, errorKey: "inbox.scheduleTimeInvalid", iso: null };
  return { ok: true, errorKey: null, iso };
}

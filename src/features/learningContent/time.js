import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { groupTimeZone } from "../../lib/zoneTime.js";
import { zoneForGroup } from "../../lib/groupTimeZones.js";
import { parseLearningInstant } from "./model.js";

// The clock a learning item is scheduled on: its chapter's, its
// organization's, or for a platform item the zone every group starts on.
export function learningItemZone(zones, item) {
  return item?.scope === "platform" ? groupTimeZone(null) : zoneForGroup(zones, { chapterId: item?.scope === "chapter" ? item.chapter_id : null });
}

// A publication or history moment on the clock given, labelled, in either language.
export function formatLearningInstant(value, lang, zone) {
  const at = parseLearningInstant(value);
  return at == null ? "" : formatGroupMoment(new Date(at), lang, zone);
}

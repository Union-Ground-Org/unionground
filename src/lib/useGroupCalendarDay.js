import { useGroupTimeZone } from "./groupTimeZones.js";
import { useZoneCalendarDay } from "./useZoneCalendarDay.js";
import { zoneDay } from "./zoneTime.js";

// An item's owning group supplies its calendar, including while the release
// switch is held. Calendar widgets keep civil keys; the browser's day never
// chooses an urgency, an initial window or a Today marker.
export function useGroupCalendarDay(group, at) {
  const zone = useGroupTimeZone(group);
  const now = useZoneCalendarDay([zone]);
  return zoneDay(at ?? now, zone);
}

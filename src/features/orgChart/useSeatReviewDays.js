import { useMemo } from "react";
import { useGroupTimeZone } from "../../lib/groupTimeZones.js";
import { useZoneCalendarDay } from "../../lib/useZoneCalendarDay.js";
import { UNSET_GROUP_TIME_ZONE, zoneDay } from "../../lib/zoneTime.js";

// One chart can include both organization-wide and chapter-scoped seats.
// Recheck confirmations when either calendar advances, including after sleep.
export function useSeatReviewDays() {
  const zone = useGroupTimeZone();
  const now = useZoneCalendarDay([zone, UNSET_GROUP_TIME_ZONE]);
  const organization = zoneDay(now, zone);
  const scoped = zoneDay(now, UNSET_GROUP_TIME_ZONE);
  return useMemo(() => ({ organization, scoped }), [organization, scoped]);
}

import { useEffect, useState } from "react";
import { groupTimeZone, nextZoneMidnight } from "./zoneTime.js";

// Redraw at the earliest midnight among all candidate clocks, even
// when the deadline chosen at load is on another clock. The existing zone
// helper handles short/long days and skipped dates. Focus/visibility catch
// up after sleep or a clock change; ordinary renders read the clock again.
export function useZoneCalendarDay(zones = []) {
  const key = [...new Set(zones.map((zone) => groupTimeZone(zone)))].sort().join("\n");
  const [, redraw] = useState(0);
  useEffect(() => {
    let timer;
    function schedule() {
      clearTimeout(timer);
      const now = new Date();
      const next = Math.min(...key.split("\n").map((zone) => nextZoneMidnight(now, groupTimeZone(zone)).getTime()));
      if (Number.isFinite(next) && next > now.getTime()) timer = setTimeout(refresh, next - now.getTime());
    }
    function refresh() {
      redraw((tick) => tick + 1);
      schedule();
    }
    function onVisible() {
      if (document.visibilityState === "visible") refresh();
    }
    schedule();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [key]);
  return new Date();
}

import { useEffect, useState } from 'react';
import { groupTimeZone, nextZoneMidnight } from '../../../../src/lib/zoneTime.js';
import { useAppActive } from '../state/useAppActive';

// The phone half of the website's useZoneCalendarDay (#9446): a screen that
// counts days redraws at the earliest midnight among the clocks of what it
// shows, never at one fixed zone's. The timer stops in the background and the
// foreground render catches up after sleep. Returns the current moment.
export function useZoneCalendarDay(zones: readonly (string | null | undefined)[]): Date {
  const names: string[] = zones.map((zone): string => groupTimeZone(zone));
  const key = [...new Set(names)].sort().join('\n');
  const active = useAppActive();
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active || !key) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule(): void {
      clearTimeout(timer);
      const now = new Date();
      const midnights: number[] = key.split('\n').map((zone): number => nextZoneMidnight(now, zone).getTime());
      const next = Math.min(...midnights);
      if (next > now.getTime()) timer = setTimeout(refresh, next - now.getTime());
    }
    function refresh(): void {
      setTick((tick) => tick + 1);
      schedule();
    }
    schedule();
    return () => clearTimeout(timer);
  }, [active, key]);
  return new Date();
}

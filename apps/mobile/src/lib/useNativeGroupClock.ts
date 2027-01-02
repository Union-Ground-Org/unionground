import { useEffect, useState } from 'react';
import { zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { formatZoneInstant, groupTimeZone } from '../../../../src/lib/zoneTime.js';
import { useApp } from '../state/AppProvider';
import { HELD_ZONES, readGroupTimeZones, type GroupTimeZones } from '../services/groupTimeZones';
import { parseDatabaseTimestamp } from './evidenceTimestamp';
import { useBusinessWriter } from './useBusinessWriter';
import { useNativeUi } from './useNativeUi';

export function useNativeGroupClock(enabled = true) {
  const { mode, organizationID, chapterMemberships, dashboard } = useApp();
  const chapterId = chapterMemberships?.find((entry) => entry.selected)?.chapterID ?? dashboard?.member?.chapterID ?? null;
  const writer = useBusinessWriter();
  const { language, regionalFormats } = useNativeUi();
  const [result, setResult] = useState<{ writer: typeof writer; organizationID: typeof organizationID; zones: GroupTimeZones } | null>(null);
  useEffect(() => {
    if (!enabled || mode !== 'authenticated') return;
    let current = true;
    void readGroupTimeZones(writer).then((zones) => {
      if (current) setResult({ writer, organizationID, zones });
    });
    return () => { current = false; };
  }, [enabled, mode, organizationID, chapterId, writer]);
  const zones = enabled && result?.writer === writer && result.organizationID === organizationID ? result.zones : HELD_ZONES;
  const memberClock = zones.released ? zones.memberClock : null;
  const viewerZone: string = memberClock && memberClock.chapterId === chapterId
    ? groupTimeZone(memberClock) : zoneForGroup(zones, { chapterId });
  return {
    zones,
    viewerZone,
    formatMoment: (value: unknown, zone = viewerZone): string | null =>
      formatZoneInstant(parseDatabaseTimestamp(value), language, zone, regionalFormats),
  };
}

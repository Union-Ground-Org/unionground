import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { HELD_GROUP_TIME_ZONES, readGroupTimeZones, zoneForGroup } from '../../../../src/lib/groupTimeZoneModel.js';
import { groupTimeZone, isTimeZone } from '../../../../src/lib/zoneTime.js';
import type { GroupTimeZones } from '../services/groupTimeZones';
import { useApp } from '../state/AppProvider';
import { withReadDeadline } from './readDeadline';

/** `enabled`: false while nothing on the screen needs the clock, so that nothing is read for it. */
export function useSessionViewerTimeZone(attempt = 0, enabled = true) {
  const { mode, session, sessionRestricted, organizationID, chapterMemberships, dashboard } = useApp();
  const chapterId = chapterMemberships?.find((entry) => entry.selected)?.chapterID ?? dashboard?.member?.chapterID ?? null;
  const active = mode === 'authenticated' && !sessionRestricted ? session : null;
  const personId = active?.user.id;
  const token = active?.access_token;
  // Not the token itself: a refreshed token is the same person and group, so the
  // clock that was read stands while it is read again, and no open picker closes.
  const signedIn = Boolean(token);
  const scope = useMemo(() => ({ personId, signedIn, organizationID, chapterId }), [personId, signedIn, organizationID, chapterId]);
  const [result, setResult] = useState<{ scope: typeof scope; attempt: number; zones: GroupTimeZones } | null>(null);
  const [failed, setFailed] = useState<{ scope: typeof scope; attempt: number } | null>(null);
  const read = useEffectEvent(async (): Promise<GroupTimeZones | null> => {
    if (!active) return null;
    try {
      const { createCapturedSessionRpcClient } = await import('../services/supabase');
      const { zones, readFailed } = await withReadDeadline(readGroupTimeZones(createCapturedSessionRpcClient(active)));
      return readFailed ? null : zones as GroupTimeZones;
    } catch { // swallow-ok: a failed read never supplies a clock for writes.
      return null;
    }
  });

  useEffect(() => {
    if (!enabled || !scope.personId || !scope.signedIn) return;
    let current = true;
    void read().then(zones => {
      if (!current) return;
      if (zones) setResult({ scope, attempt, zones });
      else setFailed({ scope, attempt });
    });
    return () => { current = false; };
  }, [scope, attempt, enabled, token]);

  const zones: GroupTimeZones = result?.scope === scope ? result.zones : HELD_GROUP_TIME_ZONES;
  const memberClock = zones.released ? zones.memberClock : null;
  const personZone = zones.released ? zones.personTimeZone : null;
  const scopedMemberZone = memberClock?.chapterId === chapterId ? memberClock.timeZone : null;
  const viewerZone: string = personZone || scopedMemberZone
    ? groupTimeZone(personZone ?? scopedMemberZone) : zoneForGroup(zones, { chapterId });
  const chapter = zones.released ? zones.chapters.find(row => row.chapterId === chapterId) : null;
  // A successful held reply confirms the server's effective group clock.
  // Before a reply or after a failed read, the same fallback is display-only.
  const candidate: string | null = !zones.released ? viewerZone
    : personZone ?? scopedMemberZone ?? (chapter ? chapter.timeZone ?? zones.organization.timeZone : null);
  // The display API intentionally has a fallback. A picker may only save
  // against a known group clock from this scope and attempt.
  const resolvedViewerZone = result?.scope === scope && result.attempt === attempt
    && candidate && isTimeZone(candidate) ? candidate : null;
  const answered = [result, failed].some((answer) => answer?.scope === scope && answer.attempt === attempt);
  return { zones, viewerZone, resolvedViewerZone, clockReading: !answered };
}

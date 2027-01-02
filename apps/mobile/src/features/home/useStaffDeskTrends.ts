import { useCallback, useEffect, useRef, useState } from 'react';

import { deskTrendsFromPayload, deskTrendsRead, type DeskTrends, type DeskUnit, type TrendRole } from '../../lib/staffDeskTrends';
import { createCapturedSessionRpcClient } from '../../services/supabase';
import { useApp } from '../../state/AppProvider';

// #14120: a Coordinator, Advisor or Admin staff Home's period read, by unit
// (month first), as the website
// desk reads it. Read on the session that asked, again on pull-to-refresh, a
// new unit or Try again. An answer for an earlier unit, role, person or
// chapter is dropped, so a switch never paints another period's figures, or
// one chapter's under the name of the next (#15813). A failed or
// malformed read is 'failed': the card says so and offers Try again, never a
// stale or invented number. `missing` marks a failure that means this database
// has no such read yet (#14680 reaches the apps before its migration).
export type StaffDeskTrendsState = {
  unit: DeskUnit;
  setUnit: (unit: DeskUnit) => void;
  retry: () => void;
  status: 'loading' | 'ready' | 'failed';
  trends: DeskTrends | null;
  missing: boolean;
};

function readIsMissing(reply: { error: unknown; status?: number }): boolean {
  const code = reply.error && typeof reply.error === 'object' && 'code' in reply.error ? reply.error.code : null;
  return code === 'PGRST202' || code === '42883' || (!code && reply.status === 404);
}

export function useStaffDeskTrends(role: TrendRole | null): StaffDeskTrendsState | null {
  const { session, refreshing, chapterMemberships, refreshChapterMemberships } = useApp();
  const chapterId = chapterMemberships.find((entry) => entry.selected)?.chapterID ?? '';
  const [unit, setUnit] = useState<DeskUnit>('month');
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ key: string; trends: DeskTrends | null; missing: boolean } | null>(null);
  const refreshMembershipsRef = useRef(refreshChapterMemberships);
  refreshMembershipsRef.current = refreshChapterMemberships;
  const refreshedKeyRef = useRef<string | null>(null);
  const key = role && session ? `${role}:${session.user.id}:${chapterId}:${unit}:${attempt}` : null;
  useEffect(() => {
    if (!role || !session || refreshing) return;
    let alive = true;
    const asked = `${role}:${session.user.id}:${chapterId}:${unit}:${attempt}`;
    // Only the same question, read again by the re-read it asked for, is held back.
    if (refreshedKeyRef.current !== asked) refreshedKeyRef.current = null;
    void (async () => {
      let trends: DeskTrends | null = null;
      let missing = false;
      try {
        const reply: { data: unknown; error: unknown; status?: number } = await createCapturedSessionRpcClient(session).rpc(deskTrendsRead(role), { p_unit: unit });
        trends = reply.error ? null : deskTrendsFromPayload(reply.data, role);
        missing = Boolean(reply.error) && readIsMissing(reply);
      } catch {
        trends = null; // swallow-ok: null shows the failed card with Try again
      }
      if (!alive) return;
      setRead({ key: asked, trends, missing });
      // #16328: when the server counted a different chapter, re-read memberships
      // once for this accepted answer so the phone catches up. A superseded
      // answer never reaches here.
      if (role === 'advisor' && trends?.chapterId && chapterId && trends.chapterId !== chapterId && refreshedKeyRef.current !== asked) {
        refreshedKeyRef.current = asked;
        void refreshMembershipsRef.current?.().catch(() => { /* swallow-ok: background scope resync */ });
      }
    })();
    return () => { alive = false; };
  }, [attempt, chapterId, refreshing, role, session, unit]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  if (!role) return null;
  const current = read && read.key === key ? read : null;
  return { unit, setUnit, retry, status: current === null ? 'loading' : current.trends ? 'ready' : 'failed', trends: current?.trends ?? null, missing: current?.missing ?? false };
}

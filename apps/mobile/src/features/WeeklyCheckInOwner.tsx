import { useRouter } from 'expo-router';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import type { WeeklyChange, WeeklyCheckInState, WeeklyScope } from '../../../../src/features/pulse/weeklyCheckIn.js';
import {
  publishWeeklyCheckIn, refreshWeeklyCheckIn, useWeeklyCheckInRequest, weeklyCheckInEntry, type WeeklyCheckInScope,
} from './weeklyCheckInAccess';
import type { OwnCheckIn, WeeklyCheckInAccess } from './WeeklyCheckInSheet';
import { usePlusChoiceHandler } from '../lib/plusChooser';
import { useBusinessWriter, useLoginBoundWriter } from '../lib/useBusinessWriter';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import { readWeeklyCheckIn, saveWeeklyCheckIn } from '../services/weeklyCheckIn';

const Sheet = lazy(() => import('./WeeklyCheckInSheet').then((module) => ({ default: module.WeeklyCheckInSheet })));

type CheckIn = NonNullable<WeeklyCheckInState['checkIn']>;
const ownOf = (scopeID: string, checkIn: CheckIn): OwnCheckIn => ({ scopeID, periodID: checkIn.period, ...checkIn.answer });

// #13762, area 7: the reads, the + choice and the sheet for one person,
// sign-in, chapter and role (WeeklyCheckInHost keys it by that scope).
export default function WeeklyCheckInOwner({ scope, visiting }: { scope: WeeklyCheckInScope; visiting: boolean }) {
  const writer = useBusinessWriter();
  return writer?.userId === scope.userID ? <Owner scope={scope} visiting={visiting} /> : null;
}

function Owner({ scope, visiting }: { scope: WeeklyCheckInScope; visiting: boolean }) {
  const router = useRouter();
  const writer = useBusinessWriter();
  const login = useLoginBoundWriter(scope.key);
  const bound = useMemo(() => ({ ...writer, client: login.client }), [login, writer]);
  const requests = useRequestGeneration(scope.key);
  const asked = useWeeklyCheckInRequest();
  // The week and answers the sheet opened on. A later read never replaces
  // them under the person's hands: every save names the revision it saw.
  const [opened, setOpened] = useState<{ access: WeeklyCheckInAccess; own: OwnCheckIn } | null>(null);
  const [closes, setCloses] = useState<string | null>(null);

  const read = useCallback(async (): Promise<WeeklyCheckInState> => {
    const ticket = requests.begin();
    try {
      const state = await readWeeklyCheckIn(bound, scope.hat);
      if (ticket.isCurrent() && login.current()) {
        publishWeeklyCheckIn({ key: scope.key, state, failed: false });
        setCloses(state.checkIn?.closes ?? null);
      }
      return state;
    } catch (error) {
      // Only a check-in the server already said is on may say that a read
      // failed; before that a failure would reveal a held feature.
      const known = weeklyCheckInEntry(scope.key);
      if (ticket.isCurrent()) publishWeeklyCheckIn(known?.state.released ? { key: scope.key, state: { released: true, checkIn: null, weeks: [] }, failed: true } : null);
      throw error;
    }
  }, [requests, bound, scope.hat, scope.key, login]);
  const refresh = useCallback(() => {
    void read().catch(() => undefined); // swallow-ok: read() has published the failure for the Pulse card.
  }, [read]);

  useEffect(() => () => publishWeeklyCheckIn(null), []);
  useEffect(() => { if (visiting) refresh(); }, [visiting, asked, refresh]);
  useEffect(() => {
    if (!visiting) return undefined;
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') refresh(); });
    return () => subscription.remove();
  }, [visiting, refresh]);
  // Leaving Pulse closes the sheet for good: coming back never reopens it on
  // the answers it had, which a sent response may have replaced.
  useEffect(() => { if (!visiting) setOpened(null); }, [visiting]);
  // When the open week ends, ask again; the server alone decides what is open.
  useEffect(() => {
    if (!visiting || closes === null) return undefined;
    const wait = Date.parse(closes) - Date.now();
    if (!(wait > 0) || wait > 8 * 24 * 60 * 60 * 1000) return undefined;
    const timer = setTimeout(refresh, wait + 1000);
    return () => clearTimeout(timer);
  }, [visiting, closes, refresh]);

  const open = useCallback(() => {
    const checkIn = weeklyCheckInEntry(scope.key)?.state.checkIn;
    if (!checkIn || !login.current()) return;
    setOpened({
      access: {
        scopeID: scope.key, periodID: checkIn.period, eligible: true, enabled: true, active: true, fullSession: true,
        sharedDemo: false, hat: scope.hat, currentChapter: scope.chapterID, memberChapter: checkIn.chapter, minimum: checkIn.minimum,
      },
      own: ownOf(scope.key, checkIn),
    });
  }, [scope, login]);
  usePlusChoiceHandler('checkin', visiting ? open : null);
  const close = useCallback(() => { setOpened(null); refreshWeeklyCheckIn(); }, []);

  const commit = useCallback(async (change: WeeklyChange) =>
    login.current() ? saveWeeklyCheckIn(bound, change) : 'unavailable' as const, [bound, login]);
  const reconcile = useCallback(async (asking: WeeklyScope) => {
    const { checkIn } = await read();
    return checkIn && checkIn.period === asking.periodID && asking.scopeID === scope.key ? ownOf(scope.key, checkIn) : 'unavailable' as const;
  }, [read, scope.key]);

  if (!opened || !visiting) return null;
  return (
    <Suspense fallback={null}>
      <Sheet open access={opened.access} own={opened.own} commit={commit} reconcile={reconcile} onClose={close}
        openHelp={(path) => { close(); router.push(path as never); }} />
    </Suspense>
  );
}

// When Home and My work read their own lists again. They used to depend on the
// whole dashboard object, which the 30-second check for new messages replaces,
// so every check made each of them read everything again.
import { useEffect, useMemo, useRef, useState } from 'react';

import type { MemberDashboard } from '../models/member';
import { onMessageCheck } from './conversationUnread';

type Reading = Pick<MemberDashboard, 'member' | 'cases' | 'notifications' | 'weeklyActions'>;

/**
 * The dashboard without its conversations: a new value after each refresh and
 * after each write the dashboard shows (a notice marked read, a saved
 * profile), and the same value while only the conversations change.
 */
export function useDashboardReading(dashboard: Reading | null): Reading | null {
  const loaded = dashboard !== null;
  const member = dashboard?.member, cases = dashboard?.cases;
  const notifications = dashboard?.notifications, weeklyActions = dashboard?.weeklyActions;
  return useMemo(
    () => (loaded ? { member, cases, notifications, weeklyActions } as Reading : null),
    [loaded, member, cases, notifications, weeklyActions],
  );
}

/**
 * How often the person has come back to this page from another one. A vote, an
 * RSVP, a form or a task finished on that page is then read, so this page
 * never goes on offering it. The first opening does not count.
 */
export function usePageReturns(focused: boolean): number {
  const [returns, setReturns] = useState(0);
  const wasFocused = useRef(focused);
  const left = useRef(false);
  useEffect(() => {
    if (!focused && wasFocused.current) left.current = true;
    if (focused && left.current) {
      left.current = false;
      setReturns((value) => value + 1);
    }
    wasFocused.current = focused;
  }, [focused]);
  return returns;
}

/**
 * When a page reads again after its own read failed: with the next check for
 * new messages that comes back, which says that the connection works again.
 * A read that goes on failing is tried after 1, 2, 4, 8 checks and so on, so
 * one that can never succeed does not read for ever with every check.
 */
export function useFailedReadRetry(failed: boolean): number {
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    if (!failed) return undefined;
    let checks = 0, next = 1;
    return onMessageCheck(() => {
      checks += 1;
      if (checks < next) return;
      next *= 2;
      setRetries((value) => value + 1);
    });
  }, [failed]);
  return retries;
}

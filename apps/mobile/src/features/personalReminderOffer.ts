import { useEffect, useSyncExternalStore } from 'react';

import { readGroupTimeZonesOutcome } from '../services/groupTimeZones';
import { usePersonalReminderAccess } from './usePersonalReminderAccess';

// A reminder needs the person's home clock, which the server gives only once
// group time zones are released for the organization (docs/contracts/time-zones-per-group.md).
// While they are held every reminder ends in "could not be loaded" and a Try
// again that can never work, so + does not offer it. A read that failed says
// nothing about the release: the choice stays, and the sheet offers the retry.
const held = new Set<string>();
const asked = new Set<string>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function usePersonalReminderOffered(): boolean {
  const { scope, writer } = usePersonalReminderAccess();
  const isHeld = useSyncExternalStore(subscribe, () => scope !== null && held.has(scope), () => false);
  useEffect(() => {
    if (!scope || !writer || asked.has(scope)) return;
    asked.add(scope);
    void readGroupTimeZonesOutcome(writer).then(({ zones, failed }) => {
      // A phone keeps an app in memory for days, so a held or a failed answer is asked
      // for again on the next return to the app; only a released one is final.
      if (failed || !zones.released) asked.delete(scope);
      if (failed || held.has(scope) === !zones.released) return;
      if (zones.released) held.delete(scope); else held.add(scope);
      for (const listener of listeners) listener();
    });
  // The writer is made anew on each render; the scope names the person it is bound to.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);
  return scope !== null && !isHeld;
}

/** Tests start with nothing answered. */
export function forgetPersonalReminderOffer(): void {
  held.clear();
  asked.clear();
}

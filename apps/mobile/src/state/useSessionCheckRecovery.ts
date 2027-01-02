import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

export const SESSION_CHECK_RETRY_INTERVAL_MS = 30_000;

/** One foreground retry at a time, owned by this exact session render. */
export function useSessionCheckRecovery(
  enabled: boolean,
  owner: object | null,
  retry: () => Promise<boolean>,
  { connected, offline }: { connected?: boolean | null; offline?: boolean } = {},
): void {
  const previousConnection = useRef(connected);
  useEffect(() => {
    const restored = previousConnection.current !== true && connected === true;
    previousConnection.current = connected;
    if (!enabled || !owner) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      if (!active || AppState.currentState !== 'active') return;
      void retry().catch(() => false).finally(schedule);
    };
    const schedule = () => {
      clearTimeout(timer);
      if (!active || AppState.currentState !== 'active') return;
      timer = setTimeout(run, SESSION_CHECK_RETRY_INTERVAL_MS);
    };
    const subscription = AppState.addEventListener('change', schedule);
    // A positive device signal can prompt an immediate check. Only the server
    // check can reopen the account. The periodic retry covers missing signals.
    if (restored && offline) run();
    else schedule();
    return () => { active = false; clearTimeout(timer); subscription.remove(); };
  }, [connected, enabled, offline, owner, retry]);
}

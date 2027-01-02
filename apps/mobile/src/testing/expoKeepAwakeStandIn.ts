import { useEffect } from 'react';

// #14589: expo-keep-awake needs the native runtime; screen tests count who
// holds the screen awake (vitest.config.mts alias).
export const keepAwakeStandIn = { active: 0 };

export function useKeepAwake() {
  useEffect(() => {
    keepAwakeStandIn.active += 1;
    return () => { keepAwakeStandIn.active -= 1; };
  }, []);
}

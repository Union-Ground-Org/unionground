import * as SecureStore from 'expo-secure-store';
import { useEffect, useSyncExternalStore } from 'react';

import { createDemoRoleTipStore, type DemoRoleTipState } from '../lib/demoRoleTip';

export const demoRoleTip = createDemoRoleTipStore({ getItem: SecureStore.getItemAsync, setItem: SecureStore.setItemAsync });

export function useDemoRoleTip(enabled: boolean): DemoRoleTipState {
  useEffect(() => {
    if (enabled) void demoRoleTip.load();
  }, [enabled]);
  return useSyncExternalStore(demoRoleTip.subscribe, demoRoleTip.get, demoRoleTip.get);
}

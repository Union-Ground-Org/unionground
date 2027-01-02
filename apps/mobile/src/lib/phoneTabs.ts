import { useEffect, useSyncExternalStore } from 'react';

import type { AndroidTab } from '../components/AndroidTabCapsule';
import type { NativeUiText } from './nativeUiCopy';

/** The five tabs as the app draws them: Android's capsule and column, and the edge of an opened screen. */
export function phoneTabs(t: NativeUiText, unread: number | null): readonly AndroidTab[] {
  return [
    { name: 'home', label: t("Home"), accessibilityLabel: t("Home, 1 of 5"), icon: 'home-outline', selectedIcon: 'home', badge: unread },
    { name: 'work', label: t("My work"), accessibilityLabel: t("My work, 2 of 5"), icon: 'briefcase-outline', selectedIcon: 'briefcase' },
    { name: 'compass', label: t("Guide"), accessibilityLabel: t("Guide, 3 of 5"), icon: 'compass-outline', selectedIcon: 'compass' },
    { name: 'campaign', label: t("Campaign"), accessibilityLabel: t("Campaign, 4 of 5"), icon: 'flag-outline', selectedIcon: 'flag' },
    { name: 'account', label: t("Account"), accessibilityLabel: t("Account, 5 of 5"), icon: 'person-circle-outline', selectedIcon: 'person-circle' },
  ];
}

// The tab host counts what is unread and stays mounted under an opened screen,
// which shows the same badge on its own copy of the tabs. No host, no badge.
let unread: number | null = null;
let hosts = 0;
const listeners = new Set<() => void>();
function publish(next: number | null) {
  if (next === unread) return;
  unread = next;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function usePublishTabUnread(count: number | null): void {
  useEffect(() => { publish(count); }, [count]);
  // A link inside an opened screen can put a second host over the first, which
  // still counts when that one leaves.
  useEffect(() => {
    hosts += 1;
    return () => { hosts -= 1; if (hosts === 0) publish(null); };
  }, []);
}
export function useTabUnread(): number | null {
  return useSyncExternalStore(subscribe, () => unread, () => null);
}

import { useSyncExternalStore } from "react";

// The width at which the shell draws the phone's chrome (App's own tablet
// threshold is 768px). The work comes first there: a page puts its "About this
// page" panel, and Tasks its side actions, after the work.
const PHONE_SHELL = "(max-width: 767px)";
const query = () => globalThis.matchMedia?.(PHONE_SHELL) ?? null;
function subscribe(changed) {
  const media = query();
  media?.addEventListener?.("change", changed);
  return () => media?.removeEventListener?.("change", changed);
}

export function usePhoneWidth() {
  return useSyncExternalStore(subscribe, () => query()?.matches === true, () => false);
}

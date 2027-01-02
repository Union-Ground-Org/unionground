// Record 12805 (motion-ios-021, motion-ios-022, motion-ios-027): a demo role
// switch signs the old persona out and the new one in, so the router passes
// through the signed-out screen, an "Opening the demo…" wait, an empty grey
// frame and a placeholder Home before the new role's Home draws. While a
// switch runs, one cover names the role being opened and hides those frames;
// RoleSwitchCover lifts it once the new role's Home has its data.
//
// The role menu starts the cover when a role is pressed and ends it when the
// switch fails. The cover keeps the role's label as the menu showed it.

import { createContext, useCallback, useState, useSyncExternalStore } from 'react';

export type HatSwitchCover = { target: string; label: string } | null;

let cover: HatSwitchCover = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function beginHatSwitchCover(target: string, label: string) {
  const attempt = { target, label };
  cover = attempt;
  emit();
  return attempt;
}

export function endHatSwitchCover(attempt: HatSwitchCover = cover): void {
  if (cover === null || cover !== attempt) return;
  cover = null;
  emit();
}

export function readHatSwitchCover(): HatSwitchCover {
  return cover;
}

export function subscribeHatSwitchCover(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Each layer defers its own notices while hidden by the role menu or cover.
export const NoticeAnnouncementsDeferred = createContext(false);

// The session check and touches follow the active switch. The root and the
// rendered label share a longer lifetime, through native fade completion.
export function useHatSwitchCover() {
  const active = useSyncExternalStore(subscribeHatSwitchCover, readHatSwitchCover, readHatSwitchCover);
  const [shown, setShown] = useState(active);
  if (active && shown !== active) setShown(active);
  const dismiss = useCallback((attempt: NonNullable<HatSwitchCover>) => {
    setShown(current => current === attempt ? null : current);
  }, []);
  return { active, shown, dismiss };
}

// A switch that never reaches its Home (a lost session, a refused sign-in the
// menu did not see) never leaves the app covered for longer than this.
export const HAT_SWITCH_COVER_LIMIT_MS = 15_000;
// The cover's fade once the new Home is ready; none under Reduce Motion.
export const HAT_SWITCH_COVER_FADE_MS = 200;

// The new role's Home is ready when the session wears that role, the router is
// on Home, Home has its data and the session check has lifted. Record 13510: on
// Android the first three were briefly true while the session check still
// covered the screen, so the cover lifted early and "Opening the demo…"
// showed for about two seconds.
export function hatSwitchArrived(target: string, now: { sampleHat: string | null; pathname: string; dashboardReady: boolean; sessionCheckShowing: boolean }): boolean {
  return now.sampleHat === target && now.pathname === '/home' && now.dashboardReady && !now.sessionCheckShowing;
}

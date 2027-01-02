import { useSyncExternalStore } from 'react';

import type { WeeklyCheckInState } from '../../../../src/features/pulse/weeklyCheckIn.js';
import { explicitLiveStaffHat } from '../lib/featureCatalog';
import { leadershipHat } from '../lib/leadershipPulse';
import type { useApp } from '../state/AppProvider';
import { useApp as useCurrentApp } from '../state/AppProvider';
import { appFeedbackLogin } from './appFeedbackSession';

// #13762, area 7: whose check-in the phone may show now, and the server's
// last answer for exactly that person, sign-in, organization, chapter and
// role. WeeklyCheckInHost in the tab layout makes the read and publishes it;
// Pulse's + and the Pulse screens only look. While the feature is held, off,
// unread or refused there is no answer, so nothing shows (staged feature
// releases contract). This module holds no client.

export type WeeklyCheckInScope = { key: string; hat: string; chapterID: string; userID: string };

type App = ReturnType<typeof useApp>;

/**
 * Null while signed out, restricted, locked, covered, between chapters, or in
 * the shared demo, which never answers for a real chapter. The hat is the one
 * Pulse is drawn for: Steward, one leadership role, or Member.
 */
export function weeklyCheckInScope(app: App): WeeklyCheckInScope | null {
  const { mode, session, dashboard, organizationID, authorizedRoles, chapterMemberships, sampleHat, locked, privacyCovered, sessionRestricted } = app;
  const userID = session?.user?.id;
  const login = appFeedbackLogin(session);
  const chapterID = dashboard?.member?.chapterID ?? null;
  if (mode !== 'authenticated' || !userID || !login || dashboard?.member?.id !== userID || !organizationID || !chapterID
    || sampleHat || app.storeDemo || app.assuranceUnavailable || app.signOutBusy
    || sessionRestricted || locked || privacyCovered) return null;
  const selected = (chapterMemberships ?? []).filter((entry) => entry.selected);
  if (selected.length > 1 || (selected[0] && (selected[0].chapterID !== chapterID || selected[0].organizationID !== organizationID))) return null;
  const roles = authorizedRoles ?? [];
  const hat = explicitLiveStaffHat(roles) === 'steward' ? 'steward' : leadershipHat(roles) ?? 'member';
  return { key: JSON.stringify([userID, login, organizationID, chapterID, hat]), hat, chapterID, userID };
}

export type WeeklyCheckInEntry = { key: string; state: WeeklyCheckInState; failed: boolean };

let entry: WeeklyCheckInEntry | null = null;
let request = 0;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function publishWeeklyCheckIn(next: WeeklyCheckInEntry | null): void {
  if (entry === next) return;
  entry = next;
  notify();
}

/** The answer already held for a scope, if any. */
export function weeklyCheckInEntry(key: string | null): WeeklyCheckInEntry | null {
  return key !== null && entry?.key === key ? entry : null;
}

/** Ask the host to read again: Pulse was refreshed, or something was saved. */
export function refreshWeeklyCheckIn(): void {
  request += 1;
  notify();
}

export function useWeeklyCheckInRequest(): number {
  return useSyncExternalStore(subscribe, () => request, () => 0);
}

/** The server's answer for the person's current scope, or null. */
export function useWeeklyCheckInEntry(): WeeklyCheckInEntry | null {
  const key = weeklyCheckInScope(useCurrentApp())?.key ?? null;
  return useSyncExternalStore(subscribe, () => weeklyCheckInEntry(key), () => null);
}

/** Whether + on Pulse offers Check in: only a member's own open week (W1, W13). */
export function useWeeklyCheckInOpen(): boolean {
  return Boolean(useWeeklyCheckInEntry()?.state.checkIn);
}

/** Test seam: forget the answer. */
export function resetWeeklyCheckIn(): void {
  entry = null;
  request = 0;
  notify();
}

import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { explicitLiveStaffHat } from '../lib/featureCatalog';
import { appFeedbackLogin } from './appFeedbackSession';
import type { AppFeedbackScope } from '../services/appFeedback';
import type { useApp } from '../state/AppProvider';

// #13905 area 2: App feedback is in the + column for every signed-in person,
// once the server says it is released for their organization and role. In
// the demo (area 5) the persona's hat is the role: the server keeps demo
// feedback as from the demo, never with a name or an email, within its
// per-visitor limit. A store demo that has not opened a persona yet, and a
// session that is locked, covered, restricted, signing out, or wearing more
// than one staff role at once, are left out.
// Sign-in proof is the bound writer's: AppFeedbackSheet offers nothing unless
// its writer's user is this person, and a writer has no user without a token.
export function appFeedbackScope(app: ReturnType<typeof useApp>): AppFeedbackScope | null {
  const { mode, session, dashboard, organizationID, authorizedRoles, sampleHat, locked, privacyCovered, sessionRestricted } = app;
  const userID = session?.user?.id;
  const login = appFeedbackLogin(session);
  const reads = app.resumeDraftReads;
  if (mode !== 'authenticated' || !userID || dashboard?.member.id !== userID
    || !login || !reads?.dashboard || !reads.memberships || !reads.staff
    || !organizationID || (app.storeDemo && !sampleHat) || app.assuranceUnavailable || app.signOutBusy
    || sessionRestricted || locked || privacyCovered) return null;
  const roles = authorizedRoles ?? [];
  const role = sampleHat ?? (roles.length === 0 ? 'member' : explicitLiveStaffHat(roles));
  if (!role) return null;
  const chapterID = dashboard.member.chapterID ?? null;
  const selected = app.chapterMemberships.filter(row => row.selected);
  if (selected.length > 1 || (selected[0]?.chapterID ?? null) !== chapterID
    || (selected[0] && selected[0].organizationID !== organizationID)) return null;
  const key = JSON.stringify([userID, login, organizationID, chapterID, role, sampleHat, app.storeDemo]);
  return { key, login, organizationID, chapterID, role };
}

export function useRefreshFeedbackOnActive(retry: () => void) {
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') retry();
    });
    return () => subscription.remove();
  }, [retry]);
}

// The sheet in the tab layout reads the server's answer and publishes the
// scope it was released for; the + chooser offers the choice only while that
// is the person's current scope. Nothing else publishes it.
let entry: { key: string; draftOnly: boolean } | null = null;
const listeners = new Set<() => void>();

export function publishAppFeedbackRelease(scopeKey: string | null, draftOnly = false): void {
  if (entry?.key === scopeKey && entry.draftOnly === draftOnly) return;
  entry = scopeKey ? { key: scopeKey, draftOnly } : null;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useFeedbackEntry() {
  return useSyncExternalStore(subscribe, () => entry, () => null);
}

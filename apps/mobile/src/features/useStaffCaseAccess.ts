import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { sessionIDFromAccessToken } from '../lib/sessionLineage';
import { staffDeskHomeRole } from '../lib/hatFunctions';
import { resumeDraftChapterSwitch, resumeDraftReadsConfirmed, subscribeResumeDrafts } from '../lib/resumeDraftHolder';
import { captureSessionWriter, createCapturedSessionRpcClient } from '../services/supabase';
import { StaffCaseReadError, type StaffCaseClient, type StaffCaseRole, type StaffCaseScope } from '../services/staffCaseIntake';
import { useApp } from '../state/AppProvider';

export type StaffCaseAccess = { key: string; practice: boolean; capture(): StaffCaseScope };
export function useStaffCaseAccess(role: StaffCaseRole) {
  const app = useApp();
  const { session, dashboard, notificationHistoryScope, organizationID } = app;
  const practice = Boolean(app.sampleHat || app.sharedDemoVisit || app.liveSampleBackend || app.storeDemo);
  const actor = session?.user.id ?? (practice ? dashboard?.member.id : undefined);
  const membership = app.chapterMemberships?.find((record) => record.selected);
  const authorizedRoles = app.authorizedRoles ?? [];
  const allowed = staffDeskHomeRole({ ...app, authorizedRoles }) === role && authorizedRoles.includes(role)
    && app.staffScopeAvailable !== false && !app.sessionRestrictionPending && typeof app.captureAccountSessionGuard === 'function';
  const chapter = membership?.chapterID;
  const token = session?.access_token;
  const sessionID = token ? sessionIDFromAccessToken(token) : null;
  const readChapterSwitch = useCallback(() => resumeDraftChapterSwitch(actor, sessionID), [actor, sessionID]);
  const switchState = useSyncExternalStore(subscribeResumeDrafts, readChapterSwitch, readChapterSwitch);
  // Live actions must bind to a readable session ID. The workspace scope is
  // useful for practice state, but does not prove a live login's lineage.
  const login = practice ? sessionID ?? notificationHistoryScope ?? 'practice' : sessionID;
  const key = allowed && login && actor && chapter && organizationID && dashboard?.member.id === actor
    && membership.organizationID === organizationID && resumeDraftReadsConfirmed(app) && !switchState.pending
    ? JSON.stringify([login, actor, organizationID, chapter, practice, role, switchState.revision]) : null;
  const currentKey = useRef<{ key: string | null } | null>(null);
  useLayoutEffect(() => {
    currentKey.current = { key };
    return () => { currentKey.current = null; };
  }, [key]);
  const access: StaffCaseAccess | null = key && actor && chapter && organizationID ? {
    key, practice,
    capture() {
      const loginCurrent = app.captureAccountSessionGuard(actor);
      const owner = currentKey.current;
      const current = () => ((practice && !session) || loginCurrent())
        && owner?.key === key && currentKey.current === owner && readChapterSwitch() === switchState;
      async function checkedSession() {
        if (!current() || !session || (!practice && !sessionID)) throw new StaffCaseReadError('scope');
        const writer = captureSessionWriter(session);
        if (writer.userId !== actor) throw new StaffCaseReadError('scope');
        const checked = await writer.session();
        const checkedID = sessionIDFromAccessToken(checked.access_token);
        const wrongLogin = (!practice || sessionID !== null) && (!checkedID || checkedID !== sessionID);
        if (!current() || checked.user.id !== actor || wrongLogin) {
          throw new StaffCaseReadError('scope');
        }
        return checked;
      }
      return {
        actor, chapter, organization: organizationID, role, practice,
        current,
        async verifySession() { await checkedSession(); },
        async connect(): Promise<StaffCaseClient> {
          // The SDK's open schema is deliberately narrowed here. The service
          // validates rows at runtime. Bind the exact checked token; a second
          // reader could pick up another login for the same account.
          const checked = await checkedSession();
          if (!current()) throw new StaffCaseReadError('scope');
          const captured: unknown = createCapturedSessionRpcClient(checked);
          return captured as StaffCaseClient;
        },
      };
    },
  } : null;
  return { app, access, allowed, switching: Boolean(switchState.pending), practice };
}

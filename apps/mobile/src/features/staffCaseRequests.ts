import { useCallback } from 'react';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { withReadDeadline } from '../lib/readDeadline';
import { sessionIDFromAccessToken } from '../lib/sessionLineage';
import { useBusinessRequestOwner } from '../lib/useBusinessWriter';
import { createCapturedSessionRpcClient, type MobileSessionWriter } from '../services/supabase';
import { useApp } from '../state/AppProvider';

export function useStaffCaseScope(caseID: string, includeWorkspace = true) {
  const owner = useBusinessRequestOwner();
  const { mode, session, organizationID, chapterMemberships, dashboard, resumeDraftReads, chosenStaffRole, sampleHat } = useApp();
  const chapter = chapterMemberships?.find((entry) => entry.selected)?.chapterID
    ?? (resumeDraftReads?.memberships === true ? null : dashboard?.member.chapterID ?? null);
  const sessionID = sessionIDFromAccessToken(session?.access_token ?? '');
  // The shared workspace key is absent for chapterless coordinators.
  return JSON.stringify([mode, owner.person, sessionID, organizationID, chapter, includeWorkspace ? owner.workspace : null, chosenStaffRole, sampleHat, caseID]);
}

export function useStaffCaseRequest(writer: MobileSessionWriter) {
  const { session, captureAccountSessionGuard } = useApp();
  const actor = session?.user.id ?? null;
  const sessionID = sessionIDFromAccessToken(session?.access_token ?? '');

  return useCallback((inScope: () => boolean, canDispatch = inScope) => {
    const sameLogin = captureAccountSessionGuard(actor);
    let replaced = false;
    const loginCurrent = () => !replaced && sameLogin();
    const isCurrent = () => inScope() && loginCurrent();
    const verifySession = async () => {
      if (!isCurrent() || !sessionID || writer.userId !== actor) throw new WriterSessionChanged();
      let current: Awaited<ReturnType<MobileSessionWriter['session']>>;
      try { current = await withReadDeadline(writer.session()); }
      catch { throw new WriterSessionChanged(); }
      const currentID = sessionIDFromAccessToken(current.access_token);
      if (current.user.id !== actor || (currentID && currentID !== sessionID)) replaced = true;
      if (!isCurrent() || !currentID) throw new WriterSessionChanged();
      return current;
    };

    const scopedWriter: MobileSessionWriter = {
      ...writer,
      session: verifySession,
      async client() {
        const current = await verifySession();
        if (!isCurrent() || !canDispatch()) throw new WriterSessionChanged();
        // Build from the exact session we checked, rather than asking the
        // actor-only writer or shared client for a possibly newer session.
        return createCapturedSessionRpcClient(current, async (input, init) => {
          if (!isCurrent() || !canDispatch()) throw new WriterSessionChanged();
          return fetch(input, init);
        });
      },
      async check() {
        const accountProof = async () => {
          if (!isCurrent()) return 'changed';
          const proof = await withReadDeadline(writer.check()).catch((): 'unavailable' => 'unavailable');
          if (proof === 'changed') replaced = true;
          return isCurrent() ? proof : 'changed';
        };
        const proof = await accountProof();
        if (proof !== 'current') return proof;
        try { await verifySession(); }
        catch {
          // session() rejects for both an unavailable auth read and a signed
          // out/replaced account. Only positive evidence retires the receipt.
          return await accountProof() === 'changed' ? 'changed' : 'unavailable';
        }
        return isCurrent() ? 'current' : 'changed';
      },
    };
    return { isCurrent, loginCurrent, writer: scopedWriter };
  }, [actor, captureAccountSessionGuard, sessionID, writer]);
}

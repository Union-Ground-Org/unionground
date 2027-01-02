import type { PostgrestSingleResponse, Session } from '@supabase/supabase-js';
import {
  legalAcceptanceReadNeeded,
  loadLegalAcceptanceState,
  recordLegalAcceptance as recordSharedLegalAcceptance,
} from '../../../../src/lib/legalAcceptance.js';
import { mobileConfig } from '../lib/config';
import type { LegalAcceptanceState } from '../lib/legalAcceptance';
import { publishVerifiedNativeTermsReceipt } from '../lib/legalReleaseGate';
import { isLiveSampleBackend } from './sampleSession';
import { createCapturedSessionRpcClient, getSupabaseClient } from './supabase';

// The native app records and reads the acceptance through
// the SAME module and the same two database functions as the website
// (public.get_my_legal_acceptance_state and public.record_legal_acceptance,
// both self-only), so there is one server contract for both platforms. With no
// backend the state stays unknown and no prompt is shown.
export async function loadLegalAcceptance(initiatingSession?: Session): Promise<LegalAcceptanceState> {
  // Until a published change is marked material nothing can require
  // re-acceptance, so the app spends no read asking; the same predicate keeps
  // the website's cold boot unchanged.
  if (legalAcceptanceReadNeeded() !== true) return null;
  // "NO TERMS FOR SAMPLE. SAMPLE HAS NO REAL
  // USERS". An unknown state renders no card and reserves no band.
  if (isLiveSampleBackend(mobileConfig)) return null;
  try {
    const client = initiatingSession ? createCapturedSessionRpcClient(initiatingSession) : getSupabaseClient();
    return await loadLegalAcceptanceState(client) as LegalAcceptanceState;
  } catch {
    // swallow-ok: when the captured client cannot be created, the receipt remains unconfirmed.
    return null;
  }
}

type AcceptanceOutcome = 'recorded' | 'interrupted' | 'unconfirmed' | 'failed';

export async function recordLegalAcceptance(
  versions: Record<string, string>, residenceState: string, ageAttested: boolean, initiatingSession: Session,
  stillOwnsConsent: () => boolean,
): Promise<AcceptanceOutcome> {
  if (isLiveSampleBackend(mobileConfig)) return 'failed';
  const publication = await publishVerifiedNativeTermsReceipt(() => versions, mobileConfig.portalBaseUrl);
  if (!publication.ran || publication.result == null || typeof publication.result !== 'object' || Array.isArray(publication.result)) return 'failed';
  const current = await getSupabaseClient()?.auth.getSession().catch(() => null);
  if (current?.error || current?.data.session?.user.id !== initiatingSession.user.id
    || current?.data.session?.access_token !== initiatingSession.access_token || !stillOwnsConsent()) return 'interrupted';

  let unconfirmed = false;
  try {
    const client = createCapturedSessionRpcClient(initiatingSession, async (input, init) => {
      // #15142: a request handed to the transport may have been recorded, so it
      // is unconfirmed until an answer says otherwise. That holds when the
      // 90-second bound of #15124 rejects its race while this fetch is still
      // pending, and when the connection drops: the card
      // reads the saved status before it says anything or sends again.
      unconfirmed = true;
      const response = await fetch(input, init);
      // PostgREST can report status zero when fetch fails or when reading a
      // received response fails. Only the latter leaves a reply to check.
      unconfirmed = response.status > 0;
      return response;
    });
    const recorded = await recordSharedLegalAcceptance({
      async rpc(name: string, args: Record<string, unknown>) {
        const reply: PostgrestSingleResponse<unknown> = await client.rpc(name, args);
        const data = reply.data;
        if (reply.status !== 0) {
          unconfirmed = reply.error
            ? !reply.error.code || reply.status >= 500
            : !(data && typeof data === 'object' && 'recorded' in data && typeof data.recorded === 'boolean');
        }
        return reply;
      },
    }, publication.result as Record<string, string>, residenceState, ageAttested);
    if (recorded) return 'recorded';
  } catch {
    // A captured client that could not be created sent nothing.
  }
  return unconfirmed ? 'unconfirmed' : 'failed';
}

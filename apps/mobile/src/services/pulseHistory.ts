import type { Session } from '@supabase/supabase-js';
import { PULSE_HISTORY_STEP, pulseHistoryWindow } from '../lib/pulseHistory';
import { createCapturedSessionRpcClient } from './supabase';

// One server read per hat; the server rechecks the hat, chapter, organization
// level and survey gate on every call.
export async function loadPulseHistory(session: Session, hat: string, weeks: number, signal: AbortSignal) {
  const result: { data: unknown; error: unknown } = await createCapturedSessionRpcClient(session).rpc('get_pulse_history', {
    p_hat: hat,
    ...(weeks > PULSE_HISTORY_STEP ? { p_week_count: weeks } : {}),
  }).abortSignal(signal);
  if (result.error) throw new Error('Weekly history could not be verified.');
  return pulseHistoryWindow(result.data);
}

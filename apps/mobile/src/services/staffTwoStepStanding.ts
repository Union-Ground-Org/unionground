import { staffTwoStepPaused } from '../lib/staffTwoStepNotice';
import { getSupabaseClient } from './supabase';

// public.get_staff_mfa_standing is the same self-only read the website makes.
// A failed read throws: the notice keeps what it last knew, so a transient
// error never paints a pause the server did not report, and reads again.
export async function loadStaffTwoStepPaused(): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const answer: { data: unknown; error: unknown } = await client.rpc('get_staff_mfa_standing');
  if (answer.error) throw answer.error;
  return staffTwoStepPaused(answer.data);
}

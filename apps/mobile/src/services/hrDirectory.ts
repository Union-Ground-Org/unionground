import { readHrDirectory, type HrDirectoryValues } from '../../../../src/features/memberSupport/hrDirectory.js';
import { withReadDeadline } from '../lib/readDeadline';
import { getSupabaseClient } from './supabase';

/**
 * The HR directory as it is stored now (#15526), hidden or not; null when there
 * is none yet. Guide practice has no server: what the page shows is what is stored.
 */
export async function loadHrDirectory(organizationId: string, shown: HrDirectoryValues): Promise<HrDirectoryValues | null> {
  const client = getSupabaseClient();
  return client ? await withReadDeadline(readHrDirectory(client, organizationId)) : shown;
}

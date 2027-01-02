import type { NativeLanguage } from '../lib/nativeUiCopy';
import { normalizeStewardWorkload, type StewardWorkload, type WorkloadConfiguration } from '../lib/stewardWorkload';
import { getSupabaseClient } from './supabase';
import { loadNativeOrganizationWorkload } from './unitSettings';

// Record #14665, area 1: the same two reads the website's Steward desk makes
// for its Workload intelligence panel (src/lib/memberApi.js): the chapter's
// workload intelligence over 12 weeks, and the organization's workload form,
// which names, orders and hides the categories. The form read is optional, as
// on the website: when it fails the categories keep their standard names.
export async function loadStewardWorkload(language: NativeLanguage, signal?: AbortSignal): Promise<StewardWorkload> {
  const client = getSupabaseClient();
  if (!client) throw new Error('The secure mobile backend is not configured.');
  const request = client.rpc('get_steward_workload_intelligence', { p_weeks: 12 });
  const [intelligence, configuration] = await Promise.all([
    signal ? request.abortSignal(signal) : request,
    loadNativeOrganizationWorkload().then((form): WorkloadConfiguration => form, (): WorkloadConfiguration => null),
  ]);
  if (intelligence.error) throw Object.assign(new Error(intelligence.error.message), { code: intelligence.error.code });
  const result = normalizeStewardWorkload(intelligence.data, configuration, language);
  // A reply the panel cannot read is a failed load (with a retry), never an
  // eligibility or privacy message.
  if (!result.available && result.reason === 'read_error') throw new Error('Workload intelligence could not be loaded right now.');
  return result;
}

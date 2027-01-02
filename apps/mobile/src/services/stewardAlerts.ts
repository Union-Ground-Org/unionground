import * as Crypto from 'expo-crypto';
import { readOpenStewardAlerts } from '../../../../src/features/memberSupport/openStewardAlerts.js';
import { readStewardAlertWords } from '../../../../src/features/memberSupport/stewardAlertWords.js';
import { mobileConfig } from '../lib/config';
import { getSupabaseClient } from './supabase';

// A phone on a weak connection needs longer than the website; after this the
// screen says that the alerts could not be loaded and offers Try again.
const NO_ANSWER_MS = 8_000;

export type StewardAlert = { id: string; memberUserId: string; memberLabel: string; scenario: string; alertedAt: string | null };
export type StewardAlertWords = {
  id: string; attemptId: string | null; memberUserId: string | null; memberLabel: string; scenario: string; status: string; completedSteps: number[]; notes: string; alertedAt: string | null; updatedAt: string | null;
};
export type StewardAlertsAnswer = { status: 'off' | 'ready' | 'failed' | 'refused'; alerts: StewardAlert[] };

/** The website's read of the open Steward alerts (#15838), on this phone's client. */
export async function loadStewardAlerts(actor: unknown): Promise<StewardAlertsAnswer> {
  const client = getSupabaseClient();
  if (!client) return { status: 'failed', alerts: [] };
  return await readOpenStewardAlerts(client, actor, { apiOrigin: mobileConfig.portalBaseUrl, randomUUID: Crypto.randomUUID, directReadMs: NO_ANSWER_MS }) as StewardAlertsAnswer;
}

/** The website's short read of the open alerts with the member's words (record 16040); null when it is not known, and an empty name when only that is missing. */
export async function loadStewardAlertWords(actor: unknown): Promise<StewardAlertWords[] | null> {
  return await readStewardAlertWords(getSupabaseClient(), actor, { unnamed: '' }) as StewardAlertWords[] | null;
}

// REQ-UG-REACTIVATION-WELCOME-BACK-20261001, native reads. The server
// keeps one last-active date per account and nothing else; the RPC records
// today and answers whether this visit follows a long absence.
// BUG-UG-WELCOME-BACK-ACTIVITY-CACHE-20261002: the display/dismissal
// decision and the activity mark are separate. The decision lasts for the app
// run (a dismissed welcome stays dismissed); the activity is recorded at most
// once per personal calendar day, so an app kept running or resumed on a later day
// records again and evaluates the return then.

import type { Session } from '@supabase/supabase-js';

import { readHomeReturnDay } from '../../../../src/features/memberHome/welcomeBack.js';
import { WELCOME_BACK_RPC, normalizeWelcomeBack } from '../lib/welcomeBackShared';
import { readUpcomingHomeEvents } from './memberHomeAttention';
import { createCapturedSessionRpcClient, getSupabaseClient, loadMobileBallots } from './supabase';

export type HomeReturnRpcClient = {
  rpc(name: string): PromiseLike<{ data: unknown; error: unknown }>;
};

type Decision = 'welcome' | 'seen';
const decisions = new Map<string, Decision>();
const recordedOn = new Map<string, string>();
const pending = new Map<string, Promise<Decision>>();

export function homeReturnDecision(userID: string): Decision | null {
  return decisions.get(userID) ?? null;
}

export function dismissHomeReturn(userID: string): void {
  decisions.set(userID, 'seen');
}

export function forgetHomeReturnDecisions(): void {
  decisions.clear();
  recordedOn.clear();
  pending.clear();
}

export async function recordMemberHomeReturn(
  session: Session,
  { client = createCapturedSessionRpcClient(session), day, stillHere = () => true }: {
    client?: HomeReturnRpcClient;
    day?: string;
    stillHere?: () => boolean;
  } = {},
): Promise<Decision> {
  const userID = session.user.id;
  const today: string | null = day ?? await readHomeReturnDay(client);
  if (!today || !stillHere()) return decisions.get(userID) ?? 'seen';
  // Days compare as YYYY-MM-DD strings. Today or an earlier day than the one
  // already recorded asks nothing.
  const recorded = recordedOn.get(userID);
  if (recorded !== undefined && recorded >= today) return decisions.get(userID) ?? 'seen';
  const attempt = `${userID}:${today}`;
  const inFlight = pending.get(attempt);
  if (inFlight) return inFlight;
  const request = Promise.resolve(client.rpc(WELCOME_BACK_RPC))
    .then(({ data, error }) => !error && normalizeWelcomeBack(data).welcomeBack)
    .catch(() => false)
    .then((welcome): Decision => {
      if (pending.get(attempt) !== request) return decisions.get(userID) ?? 'seen';
      pending.delete(attempt);
      // An older day's answer that settles after a later day's (an app
      // suspended with day D's read in flight and resumed on day D+1) is
      // stale: it never moves the recorded day back and never replaces the
      // later decision.
      const latest = recordedOn.get(userID);
      if (latest !== undefined && latest > today) return decisions.get(userID) ?? 'seen';
      // One attempt per day, answered or not; a later day asks again.
      recordedOn.set(userID, today);
      // A new welcome replaces an earlier dismissal; otherwise the run's own
      // decision (including an undismissed welcome) is kept.
      if (welcome) decisions.set(userID, 'welcome');
      else if (!decisions.has(userID)) decisions.set(userID, 'seen');
      return decisions.get(userID) ?? 'seen';
    });
  pending.set(attempt, request);
  return request;
}

export type WelcomeBackExtras = {
  // null is an unavailable read; an empty array is a confirmed empty result.
  openPolls: { id: string; title: string }[] | null;
  events: { id: string; title: string; startsAt: string }[] | null;
};

// Open votes and the next two weeks of events, both through the same RLS the
// Voting and Events screens use. Read once, only for a welcome back.
export async function loadWelcomeBackExtras(chapterID: string | null, nowMs: number = Date.now()): Promise<WelcomeBackExtras> {
  const supabase = getSupabaseClient();
  if (!supabase) return { openPolls: null, events: null };
  const [ballotRead, eventRead] = await Promise.allSettled([
    loadMobileBallots(),
    readUpcomingHomeEvents(supabase, { chapterID, nowMs, days: 14, limit: 10 }),
  ]);
  const ballots = ballotRead.status === 'fulfilled' ? ballotRead.value : null;
  return {
    openPolls: ballots?.filter((item) => !item.closed && item.receiptCode === null).map((item) => ({ id: item.id, title: item.title })) ?? null,
    events: eventRead.status === 'fulfilled' ? eventRead.value : null,
  };
}

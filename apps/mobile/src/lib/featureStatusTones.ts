import type { StatusTone } from '../theme/statusRamp';

// Record #12808 and standards 2.8: ballots, chapter connections and partner
// agreements showed every state on one khaki or mint chip, so Needs attention
// looked like Configured, Draft like Active, and Open for voting like Voting
// closed. Each state now names its tone; the word still carries the meaning.

/** ios-member-255, android-steward-281, android-admin-281, android-advisor-242. */
export function ballotStatusTone(ballot: { voted: boolean; closed: boolean; canVote: boolean }): StatusTone {
  if (ballot.voted) return 'ok';
  if (ballot.closed || !ballot.canVote) return 'neutral';
  return 'info';
}

/**
 * ios-admin-045, android-admin-020, ios-vp-191, android-vp-335. Needs attention
 * is owed by the admin, so amber, not red (standards 2.8).
 */
export const CONNECTION_STATUS_TONES: Readonly<Record<string, StatusTone>> = {
  unset: 'neutral', configuring: 'info', active: 'ok', error: 'due', disabled: 'neutral',
};

/** ios-coordinator-396, ios-advisor-425, ios-advisor-427. */
export const AGREEMENT_STATUS_TONES: Readonly<Record<string, StatusTone>> = {
  draft: 'neutral', requested: 'due', accepted: 'info', active: 'ok', declined: 'neutral', closed: 'neutral',
};

export function toneFrom(map: Readonly<Record<string, StatusTone>>, key: string): StatusTone {
  const tone: StatusTone | undefined = Object.hasOwn(map, key) ? map[key] : undefined;
  return tone ?? 'neutral';
}

/** ios-admin-052, android-admin-026: a failed run is wrong, a missed run is due. */
export const JOB_HEALTH_TONES: Readonly<Record<string, StatusTone>> = {
  healthy: 'ok', running: 'info', skipped: 'neutral', stale: 'due', failing: 'danger', acknowledged: 'neutral',
};

/** Jobs that need someone (a failed or missed run) come first; the rest keep their order. */
export function jobsNeedingAttentionFirst<T extends { health: string }>(jobs: readonly T[]): T[] {
  const needs = (job: T) => job.health === 'failing' || job.health === 'stale';
  return [...jobs.filter(needs), ...jobs.filter((job) => !needs(job))];
}

/**
 * ios-steward-062, ios-steward-432, android-steward-018: waiting on the steward
 * is due. In review is the steward's to finish, so amber on this desk
 * (standards 2.8).
 */
export const STEWARD_DESK_STATUS_TONES: Readonly<Record<string, StatusTone>> = {
  requested: 'due', acknowledged: 'info', closed: 'neutral', submitted: 'due', in_review: 'due', active: 'info', resolved: 'ok',
};

/** ios-advisor-004, android-vp-013: red stays for late or wrong, so Urgent is due. */
export const COACHING_ATTENTION_TONES: Readonly<Record<string, StatusTone>> = {
  watch: 'neutral', support: 'info', urgent: 'due', resolved: 'ok',
};

const ENDED_CASE_WORDS = new Set(['closed', 'settled', 'withdrawn']);

/**
 * ios-vp-339, android-advisor-297: a resolved case is green (Resolved is green everywhere), a case that ended otherwise is grey, and a live stage is
 * info.
 */
export function caseStageTone(item: { status?: string | null; step?: string | null }): StatusTone {
  const words = [item.status, item.step].map((word) => (word ?? '').trim().toLowerCase());
  if (words.includes('resolved')) return 'ok';
  return words.some((word) => ENDED_CASE_WORDS.has(word)) ? 'neutral' : 'info';
}

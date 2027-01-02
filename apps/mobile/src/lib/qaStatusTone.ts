import type { StatusTone } from '../theme/statusRamp';

// Record #12808 (ios-steward-383, ios-coordinator-422, ios-advisor-359,
// ios-vp-091, android-vp-343) and standards 2.8: Open, Replied and Accepted
// questions all resolved to one tone, so an accepted answer looked like a
// mere reply and an unanswered question did not stand out. Open (no answer
// yet, someone must follow up) is due, Replied info, Accepted ok.
const QA_TONES: Record<string, StatusTone> = { open: 'due', replied: 'info', accepted: 'ok' };

export function qaStatusTone(status: string): StatusTone {
  return Object.hasOwn(QA_TONES, status) ? QA_TONES[status]! : 'neutral';
}

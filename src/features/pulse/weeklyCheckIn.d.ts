export type WeeklyWorkload = 'lighter' | 'same' | 'heavier';
export type WeeklySafety = 'yes' | 'no' | 'skip';
export type WeeklyMeasure = WeeklyWorkload | WeeklySafety | 'didNotAnswer' | 'answered';
export type WeeklyAnswers = { workload: WeeklyWorkload; safety: WeeklySafety };

export declare const WEEKLY_WORKLOADS: readonly WeeklyWorkload[];
export declare const WEEKLY_SAFETY: readonly WeeklySafety[];
export declare const WEEKLY_MEASURES: readonly WeeklyMeasure[];

export type WeeklyCheckInWord =
  | 'title' | 'privacy' | 'shared' | 'limit' | 'workload' | 'lighter' | 'same' | 'heavier'
  | 'safety' | 'yes' | 'no' | 'skip' | 'warning' | 'help' | 'incomplete' | 'review' | 'change'
  | 'send' | 'edit' | 'cancel' | 'withdraw' | 'confirm' | 'again' | 'removing' | 'sending'
  | 'withdrawing' | 'checking' | 'answered' | 'withdrawn' | 'uncertain' | 'stale' | 'failed'
  | 'unavailable' | 'check' | 'retry' | 'notSent' | 'sendAgain' | 'invite' | 'open' | 'openAnswered'
  | 'summaryTitle' | 'week' | 'rounded' | 'hidden' | 'hiddenReason' | 'summaryFailed' | 'older' | 'newer'
  | 'sumLighter' | 'sumSame' | 'sumHeavier' | 'sumYes' | 'sumNo' | 'sumSkip' | 'sumDidNotAnswer' | 'sumAnswered'
  | 'ownTitle' | 'ownDelete' | 'ownConfirm' | 'ownConfirmYes' | 'ownDeleting' | 'ownDeleted' | 'ownFailed';
export type WeeklyCheckInWords = Record<WeeklyCheckInWord, string>;
export declare const weeklyCheckInCopy: { readonly en: WeeklyCheckInWords; readonly es: WeeklyCheckInWords };
export declare const WEEKLY_MEASURE_WORDS: Readonly<Record<WeeklyMeasure, WeeklyCheckInWord>>;

export type WeeklyOwnAnswer = { revision: string } & ({ kind: 'empty' | 'withdrawn' } | ({ kind: 'answered' } & WeeklyAnswers));
export type WeeklyClosedWeek = {
  monday: string;
  figures: Record<WeeklyMeasure, number> | null;
  own: ({ period: string; revision: string } & WeeklyAnswers) | null;
};
export type WeeklyCheckInState = {
  released: boolean;
  checkIn: { period: string; chapter: string; monday: string; closes: string; minimum: number; answer: WeeklyOwnAnswer } | null;
  weeks: readonly WeeklyClosedWeek[];
};
export declare const WEEKLY_CHECK_IN_OFF: WeeklyCheckInState;
export function weeklyCheckInRead(value: unknown): WeeklyCheckInState;

// scopeID changes with the person, sign-in, organization, chapter or role;
// periodID is the open chapter week and the first send's expected token.
export type WeeklyScope = { scopeID: string; periodID: string };
export type WeeklyOwn = WeeklyScope & WeeklyOwnAnswer;
export type WeeklyChange = WeeklyScope & { expected: string } & (
  | { operation: 'withdraw' | 'delete' }
  | ({ operation: 'send' | 'edit' | 'resend' } & WeeklyAnswers)
);
export type WeeklyOutcome = 'stale' | 'uncertain' | 'unavailable'
  | (WeeklyScope & { kind: 'confirmed'; expected: string; revision: string });
export function weeklySaveOutcome(value: unknown, scope: WeeklyScope, expected: string): WeeklyOutcome;
export function weeklySaveRefused(error: unknown): boolean;
export function weeklyCheckInMissing(error: unknown): boolean;
export function weeklySaveArguments(change: WeeklyChange): Record<string, string | null>;
export function weeklyOwnValid(scope: WeeklyScope, own: WeeklyOwn | null | undefined): own is WeeklyOwn;

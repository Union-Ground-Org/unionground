import type { WeeklyAnswers, WeeklyChange, WeeklyOutcome, WeeklyOwn, WeeklyScope } from './weeklyCheckIn.js';

export type WeeklyCheckInStep =
  | { page: 'current' | 'removing'; own: WeeklyOwn }
  | { page: 'questions'; own: WeeklyOwn; draft: Partial<WeeklyAnswers> }
  | { page: 'review'; own: WeeklyOwn; answers: WeeklyAnswers; notSent?: boolean }
  | { page: 'sending' | 'withdrawing' | 'checking' | 'unavailable' }
  | { page: 'reconcile'; expected: string; stale: boolean; failed: boolean; attempt?: WeeklyAnswers };

export type WeeklyCheckInFlow = {
  step: WeeklyCheckInStep;
  check: () => Promise<void>;
  choose: (answers: Partial<WeeklyAnswers>) => void;
  review: () => void;
  change: () => void;
  ask: () => void;
  remove: () => void;
  back: () => void;
  send: () => Promise<void>;
  withdraw: () => Promise<void>;
};

export function useWeeklyCheckInFlow(options: {
  own: WeeklyOwn;
  commit: (change: WeeklyChange) => Promise<WeeklyOutcome>;
  reconcile: (scope: WeeklyScope) => Promise<WeeklyOwn | 'unavailable' | 'uncertain'>;
  withDeadline: <T>(read: Promise<T>) => Promise<T>;
}): WeeklyCheckInFlow;

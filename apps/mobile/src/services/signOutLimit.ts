import { tagSignOutProvenance } from './signOutFailure';

// #16275: the server steps of a sign-out share one limit. Each call has its
// own (services/authFetch.ts), and in a row they came to about three and a
// half minutes behind a server that did not answer.
export const SIGN_OUT_SERVER_LIMIT_MS = 20_000;
// What is left for the revoke once the server has prepared the sign-out, so a
// slow server that does answer is not cut off before the step that counts.
export const SIGN_OUT_REVOKE_LEAST_MS = 10_000;
// Then the server is asked once whether it has ended the session after all.
export const SIGN_OUT_ENDED_CHECK_MS = 5_000;
const TICK_MS = 500;

export type SignOutLimit = {
  /** The step's answer, or a `transport` failure once the shared limit has passed; no step starts after it. */
  wait<T>(step: () => Promise<T> | PromiseLike<T>): Promise<T>;
  /** Leaves at least this much for the steps still to come. */
  atLeast(ms: number): void;
};

export function startSignOutLimit(limitMs = SIGN_OUT_SERVER_LIMIT_MS): SignOutLimit {
  let left = limitMs;
  return {
    atLeast(ms) { left = Math.max(left, ms); },
    async wait(step) {
      const silent = () => tagSignOutProvenance(new Error('Union Ground did not answer in time.'), 'transport');
      if (left <= 0) throw silent();
      let last = Date.now();
      // Counted in ticks: while the phone holds the app still, no answer can
      // arrive, so that time is not the server's.
      const spend = () => {
        const now = Date.now();
        left -= Math.min(Math.max(now - last, 0), 2 * TICK_MS);
        last = now;
      };
      let timer: ReturnType<typeof setInterval> | undefined;
      try {
        // A late answer or refusal of the step lands in this race, unread.
        return await Promise.race([
          Promise.resolve(step()),
          new Promise<never>((_, reject) => { timer = setInterval(() => { spend(); if (left <= 0) reject(silent()); }, TICK_MS); }),
        ]);
      } finally {
        clearInterval(timer);
        spend();
      }
    },
  };
}

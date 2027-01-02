// TEST-UNIONGROUND-ROOT-TESTS-RACE-UNDER-LOAD-20261224 (#15800).
//
// React draws a change in one scheduler step and runs its effects in the next.
// Testing Library lets React finish before findBy*, waitFor and
// waitForElementToBeRemoved return, with one setTimeout(0). On a loaded machine
// that timer fires before React's next step (a setImmediate), and the test goes
// on with the screen drawn but its effects not run: a read not started, focus
// not moved, a click lost. That dropped merge groups at random.
//
// So those helpers also let React's own queue run empty. A step of idle
// priority runs only after every other step that is due. Nothing else changes:
// a wait that fails still fails at once, and work that waits for a reply or a
// timer is not waited for.
import { createRequire } from "node:module";
import { configure, getConfig } from "@testing-library/react";
import { expect } from "vitest";

// React's own copy of the scheduler; another copy would have another queue.
const { unstable_IdlePriority: idle, unstable_cancelCallback: cancel, unstable_scheduleCallback: schedule } = createRequire(createRequire(import.meta.url).resolve("react-dom"))("scheduler");
// The real timers, whatever a test fakes later.
const { clearTimeout: stop, setTimeout: start } = globalThis;
// A component that keeps itself busy must not hang the test: the wait ends here
// and names the test, which goes on as it did before this helper.
const LIMIT_MS = 1_000;
// An effect that sets state is drawn in a later step, whose effects may set
// state again. The queue can look empty in between, so ask this many times.
const TURNS = 5;

// One limit for all turns together.
function idleSteps(turns) {
  return new Promise((resolve) => {
    let task;
    const timer = start(() => { cancel(task); resolve(false); }, LIMIT_MS);
    const turn = (left) => {
      if (!left) { stop(timer); resolve(true); return; }
      // The next turn starts after the microtasks in which React plans its work.
      task = schedule(idle, () => { void Promise.resolve().then(() => turn(left - 1)); });
    };
    turn(turns);
  });
}

// For a test on a fake clock, which these helpers cannot use: wait for this
// before moving the clock, so that the effects have set their timers.
export async function reactIdle() {
  if (await idleSteps(TURNS)) return;
  console.warn(`reactIdle: React still had work after ${LIMIT_MS} ms in "${expect.getState().currentTestName ?? "a test"}"`);
}

// React may have drawn a found element again while it came to rest (Home does,
// when the half that rearranges its cards arrives). The test then needs the one
// on the page, so ask once more, briefly; what is gone for good stays as found.
const REPLACED_MS = 100;
const gone = (found) => (Array.isArray(found) ? found.some(gone) : typeof Node !== "undefined" && found instanceof Node && !found.isConnected);

async function onThePage(callback, found) {
  if (!gone(found)) return found;
  const { asyncUtilTimeout } = getConfig();
  configure({ asyncUtilTimeout: REPLACED_MS });
  let again;
  try { again = callback(); } finally { configure({ asyncUtilTimeout }); }
  // A query with a time limit of its own keeps it, so this ends the second look.
  let timer;
  const enough = new Promise((resolve) => { timer = start(() => resolve(found), REPLACED_MS); });
  return Promise.race([again.catch(() => found), enough]).finally(() => stop(timer));
}

export function waitForReactAfterQueries() {
  const { asyncWrapper } = getConfig();
  configure({ asyncWrapper: (callback) => asyncWrapper(async () => { const found = await callback(); await reactIdle(); return onThePage(callback, found); }) });
}

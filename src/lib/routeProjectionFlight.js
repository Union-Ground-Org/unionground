// One route projection at a time, with a dirty bit.
//
// The signed-in shell re-projects its route whenever the member resource
// registry changes. The registry changes when each read starts and again when
// it settles, so a cold staff route used to start well over a hundred full
// projections that all waited on the same reads and then ran back to back.
// This keeps one projection in flight. A request that arrives while one runs
// marks the flight dirty and keeps the newest arguments; when the running pass
// settles, exactly one more pass runs with them. Every caller's promise
// settles after a pass that started after that caller asked, so a caller that
// invalidated resources first (Retry, a saved change) still sees them re-read.
// A queued re-run whose key moved while it waited (a sign-in change that asks
// for no projection) is dropped and its callers are answered with nothing,
// as a pass refused by its own guards would answer them.
//
// A request whose key differs from the running pass (another loader, member
// or route, or a projection epoch moved by a sign-in change or scope reset)
// does not wait: it starts at once, as before, and the superseded pass can no
// longer commit because the new one takes a newer epoch.
export function createRouteProjectionFlight() {
  let flight = null;

  const start = (run, keyFor) => {
    const entry = { key: null, pending: null };
    flight = entry;
    // Called synchronously, so the pass takes its epoch before this returns.
    let promise;
    try {
      promise = Promise.resolve(run());
    } catch (error) {
      promise = Promise.reject(error);
    }
    entry.key = keyFor();
    const settled = () => {
      if (flight !== entry) return;
      flight = null;
      const next = entry.pending;
      if (!next) return;
      if (!sameKey(entry.key, next.keyFor())) {
        next.resolve(undefined);
        return;
      }
      start(next.run, next.keyFor).then(next.resolve, next.reject);
    };
    promise.then(settled, settled);
    return promise;
  };

  return {
    request(run, keyFor) {
      if (!flight || !sameKey(flight.key, keyFor())) {
        const waiting = flight?.pending;
        if (flight) flight.pending = null;
        const promise = start(run, keyFor);
        // Callers queued behind a superseded pass are answered by its
        // replacement, which started after all of them asked.
        if (waiting) promise.then(waiting.resolve, waiting.reject);
        return promise;
      }
      if (flight.pending) {
        flight.pending.run = run;
        flight.pending.keyFor = keyFor;
        return flight.pending.promise;
      }
      const pending = { run, keyFor };
      pending.promise = new Promise((resolve, reject) => {
        pending.resolve = resolve;
        pending.reject = reject;
      });
      flight.pending = pending;
      return pending.promise;
    },
  };
}

function sameKey(left, right) {
  if (left === right) return true;
  if (!left || !right) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.is(left[key], right[key]));
}

export const SHELL_LOAD_DEADLINE_MS = 10_000;

export function createLoadTimeoutError(message = "Request timed out") {
  if (typeof DOMException === "function") return new DOMException(message, "TimeoutError");
  const error = new Error(message);
  error.name = "TimeoutError";
  return error;
}

export function withLoadDeadline(work, timeoutMs = SHELL_LOAD_DEADLINE_MS) {
  const promise = typeof work === "function" ? work() : work;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = globalThis.setTimeout(() => reject(createLoadTimeoutError()), timeoutMs);
    }),
  ]).finally(() => globalThis.clearTimeout(timer));
}

// A desk read that may take a read started before the desk mounted
// applies its own deadlines (the started read's wait, then a full one for the
// desk's own read), so useDesk must not cut it short with a second clock that
// started at the take. Such a read is marked; an unmarked one keeps useDesk's.
const OWNS_LOAD_DEADLINE = Symbol("ownsLoadDeadline");

export function markOwnsLoadDeadline(promise) {
  promise[OWNS_LOAD_DEADLINE] = true;
  return promise;
}

export function ownsLoadDeadline(work) {
  return Boolean(work && work[OWNS_LOAD_DEADLINE] === true);
}

// Union Ground has no member PIN sign-in, so no session is ever a restricted
// PIN session and no refusal is ever a request for a fuller sign-in. The
// shared screens ask these questions in many places; here the answer is always
// no, in one file, instead of a different edit in each screen.
export const STEP_UP_ERROR = "step-up-required";

/** @param {unknown} _error */
export function isStepUpRequired(_error) {
  return false;
}

/** @param {unknown} _session */
export function sessionMayBeRestricted(_session) {
  return false;
}

/** @param {unknown} _error */
export function refusedForRestriction(_error) {
  return false;
}

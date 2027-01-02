// The Steward desk answers a caseload read that got no answer with an empty
// list and `caseloadUnavailable`, not with an error. After a good read that
// answer would close the open case and lose what is typed in it, so
// the last good caseload stays, marked as not read again. A refused read
// (`caseloadRefused`) replaces it, and then only a good read brings cases back.
const CASELOAD_FIELDS = ["caseload", "caseloadUnavailable", "caseClocksUnavailable", "caseloadTruncated",
  "activeCaseloadTruncated", "caseloadWindow", "caseUpdatesUnavailable"];

export function keepReadCaseload(current, next) {
  if (!next?.caseloadUnavailable || next.caseloadRefused || !current?.caseload || current.caseloadUnavailable) return next;
  return { ...next, ...Object.fromEntries(CASELOAD_FIELDS.map((name) => [name, current[name]])), caseloadNotReadAgain: true };
}

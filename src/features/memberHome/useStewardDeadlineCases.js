import { useEffect, useEffectEvent, useState } from "react";

// A steward's Home counts down to the next step deadline on the cases
// they handle, as a member's Home does for their own. The steward desk's own
// caseload read (caseloadOnly: steward_user_id = the reader, each case with
// its nextDeadline) is the source; nothing new is read from the database.
// null while unread, signed out of the steward hat, or for another scope;
// { cases, unavailable } once read.
//
// Tooling ledger 1320: the desk answers a failed caseload read with
// caseloadUnavailable rather than an error, and that is unavailable too, never
// "no deadlines". `attempt` reads again (a Home arrival, a Try again) without
// leaving the scope, so the last countdown stays on screen while it is read.
export function useStewardDeadlineCases(loadDesk, enabled, scope, attempt = 0) {
  const key = enabled && loadDesk && scope ? scope : "";
  const [state, setState] = useState({ key: "", value: null });
  const load = useEffectEvent(() => loadDesk({ caseloadOnly: true }));
  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    Promise.resolve().then(load).then((desk) => {
      // The step deadlines are part of the countdown too; a failed
      // read of them is unavailable, never a countdown to each case's own date.
      const unavailable = desk?.caseloadUnavailable === true || desk?.caseClocksUnavailable === true;
      const cases = unavailable ? [] : (desk?.caseload ?? []).filter((item) => item?.status === "active");
      if (!cancelled) setState({ key, value: { cases, unavailable } });
    }, () => {
      if (!cancelled) setState({ key, value: { cases: [], unavailable: true } });
    });
    return () => { cancelled = true; };
  }, [key, attempt]);
  return state.key === key ? state.value : null;
}

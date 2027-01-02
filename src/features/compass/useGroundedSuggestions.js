// The suggested questions to show, once Compass's own
// question path has said which it grounds (./suggestedQuestions.js). Until
// the check answers, and after it fails, only the figures questions "Our
// numbers" answers are offered. The check runs again for a new person,
// organization, session or list, and a late answer for an old one is ignored.
import { useEffect, useMemo, useState } from "react";
import { requestSuggestionCheck } from "../../lib/guideApi.js";
import { groundedSuggestions, suggestionsToCheck, withoutCaseFigureQuestions } from "./suggestedQuestions.js";

export function useGroundedSuggestions(offered, { session, scopeKey, staffDataAvailable = false, caseFigures = true } = {}) {
  const list = withoutCaseFigureQuestions(offered, { staffDataAvailable, caseFigures });
  const toCheck = suggestionsToCheck(list, { staffDataAvailable });
  const key = scopeKey && Array.isArray(list) ? JSON.stringify([scopeKey, toCheck]) : null;
  // A return to an earlier hat or chapter is a new check, even when
  // the list has exactly the same questions as the last time.
  const owner = useMemo(() => ({ key }), [key]);
  const [checked, setChecked] = useState({ owner: null, grounded: null });
  useEffect(() => {
    if (!key) return undefined;
    let current = true;
    // Started inside the promise so even a synchronous failure only offers nothing.
    Promise.resolve().then(() => requestSuggestionCheck(session, toCheck))
      .then((grounded) => { if (current) setChecked({ owner, grounded: new Set(grounded) }); })
      .catch(() => { if (current) setChecked({ owner, grounded: null }); }); // swallow-ok: an unchecked suggestion is never offered; typed questions still go to Compass
    return () => { current = false; };
    // The key names the person, organization, session and list checked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner]);
  return groundedSuggestions(list, { staffDataAvailable, grounded: checked.owner === owner ? checked.grounded : null });
}

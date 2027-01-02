import { useCallback, useEffect, useMemo, useState } from "react";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { isMissingRpcError } from "../unionCatalog/catalogSearch.js";

// A database without the function (PGRST202, 42883) has never retired the
// chapter topic, so people keep what they had: no alert and no retry. Every
// other failure stays unknown.
export function destinationFromError(error) {
  return isMissingRpcError(error) ? "chapter" : "unknown";
}

// The database's own answer. An explicit null is an answer too: this session
// has no place to send app feedback, as in a restricted PIN session.
// That is "retired": no topic and no pointer, but nothing failed, so no alert
// and no Try again that could never succeed.
export function destinationFromAnswer(answer) {
  if (answer === null) return "retired";
  return answer === "chapter" || answer === "developers" ? answer : "unknown";
}

// This decision is global, independent of the caller's eligibility, the
// developer switch and the availability of the legal pack. Only the DB can
// explicitly restore the chapter topic after retirement.
export async function readFeedbackDestination(client) {
  try {
    const { data, error } = await withLoadDeadline(() => client.rpc("get_app_feedback_destination"));
    if (error) return destinationFromError(error);
    return destinationFromAnswer(data);
  } catch { // swallow-ok: fail closed for this topic only, with an in-place retry.
    return "unknown";
  }
}

// Key the answer to a single visit and reader. A slow answer cannot replace
// a newer one, including a retirement refusal from a concurrent insert.
// `checking` is true until this read answers, so nobody is told it failed
// before it has. While the same visit is read again its settled answer stays:
// coming back to the page is not a change of route, and must not lock a form
// or drop a send. The server still refuses a retired topic and an unreleased
// sender itself. `settled` is new with every answer, so a reader of the route
// reads again after each one, also when the answer is the same.
export function useFeedbackDestination(key, read) {
  const [turn, setTurn] = useState(0);
  const [answer, setAnswer] = useState(null);
  const retry = useCallback(() => setTurn((old) => old + 1), []);
  // A new object for every read, and for every return to the same visit.
  const run = useMemo(() => (key ? { key, turn, read } : null), [key, turn, read]);
  useEffect(() => {
    if (!run) return undefined;
    let current = true;
    const publish = (value) => {
      if (current) setAnswer({ run, value });
    };
    void Promise.resolve().then(run.read).then(publish, () => publish("unknown"));
    return () => { current = false; };
  }, [run]);
  const answered = run !== null && answer?.run === run;
  const kept = answered || (run !== null && answer?.run.key === key && answer.value !== "unknown");
  return { destination: kept ? answer.value : "unknown", checking: !answered, settled: kept ? answer : null, retry };
}

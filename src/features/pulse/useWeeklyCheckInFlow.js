import { useRef, useState } from "react";
import { useRequestGeneration } from "../../lib/useRequestGeneration.js";
import { weeklyOwnValid } from "./weeklyCheckIn.js";

function start(own) {
  return own.kind === "empty" ? { page: "questions", own, draft: {} } : { page: "current", own };
}

/**
 * Area 7: the steps of one weekly check-in, the same on the website
 * and on both phones (moved here from the phone's sheet). A completed
 * request is not proof of a change: only a new revision for this scope is.
 *
 * Pages: questions, review, sending, withdrawing, current, removing,
 * reconcile, checking and unavailable. On review, `notSent` means a read after
 * an unconfirmed send showed the response unchanged, so the person's own
 * answers are back for review and Send again. That send may still
 * land after the read, so the notice claims no certainty, and Send again
 * carries the same expected revision: a late write turns it into a stale
 * result, never a second response.
 *
 * `withDeadline` bounds the read only. A save waits for its answer: a timer
 * that does not stop the request sent a slow save that still landed to the
 * check page.
 */
export function useWeeklyCheckInFlow({ own, commit, reconcile, withDeadline }) {
  const [step, setStep] = useState(() => start(own));
  const scope = { scopeID: own.scopeID, periodID: own.periodID };
  const requests = useRequestGeneration(own.scopeID);
  const busy = useRef(false);

  async function apply(change) {
    if (busy.current) return;
    busy.current = true;
    const ticket = requests.begin();
    const { expected } = change;
    // The answers of an unconfirmed send, edit or resend are kept only until
    // the read says whether anything changed.
    const attempt = change.operation === "withdraw" ? undefined : { workload: change.workload, safety: change.safety };
    const blocked = { page: "reconcile", expected, stale: false, failed: false, attempt };
    setStep({ page: change.operation === "withdraw" ? "withdrawing" : "sending" });
    try {
      const result = await commit(change);
      if (!ticket.isCurrent()) return;
      if (result === "unavailable") setStep({ page: "unavailable" });
      else if (result === "stale") setStep({ ...blocked, stale: true });
      else if (result === "uncertain" || result.kind !== "confirmed"
        || result.scopeID !== scope.scopeID || result.periodID !== scope.periodID
        || result.expected !== expected || !result.revision?.trim()
        || result.revision === expected || result.revision === scope.periodID) setStep(blocked);
      else {
        const revision = result.revision;
        setStep({ page: "current", own: change.operation === "withdraw"
          ? { ...scope, revision, kind: "withdrawn" }
          : { ...scope, revision, kind: "answered", workload: change.workload, safety: change.safety } });
      }
    } catch { // swallow-ok: a save with no readable answer is shown as unconfirmed, and only a read settles it.
      if (ticket.isCurrent()) setStep(blocked);
    } finally {
      busy.current = false;
    }
  }

  async function check() {
    if (step.page !== "reconcile" || busy.current) return;
    busy.current = true;
    const ticket = requests.begin();
    setStep({ page: "checking" });
    try {
      const current = await withDeadline(reconcile(scope));
      if (!ticket.isCurrent()) return;
      if (current === "unavailable") setStep({ page: "unavailable" });
      else if (current === "uncertain" || !weeklyOwnValid(scope, current)
        || (step.stale && current.revision === step.expected)
        || (current.kind === "empty" && step.expected !== scope.periodID)) setStep({ ...step, failed: true });
      // Unchanged since the attempt: nothing was kept, so the answers return
      // for review. Any other revision is authoritative and they are dropped.
      else if (!step.stale && step.attempt && current.revision === step.expected) {
        setStep({ page: "review", own: current, answers: step.attempt, notSent: true });
      } else setStep(start(current));
    } catch { // swallow-ok: a failed read keeps the step and offers Try again.
      if (ticket.isCurrent()) setStep({ ...step, failed: true });
    } finally {
      busy.current = false;
    }
  }

  return {
    step,
    check,
    choose: (answers) => setStep((now) => (now.page === "questions" ? { ...now, draft: { ...now.draft, ...answers } } : now)),
    review: () => setStep((now) => (now.page === "questions" && now.draft.workload && now.draft.safety
      ? { page: "review", own: now.own, answers: { workload: now.draft.workload, safety: now.draft.safety } } : now)),
    change: () => setStep((now) => (now.page === "review" ? { page: "questions", own: now.own, draft: now.answers } : now)),
    // Editing and answering again both start blank: no answer is preselected.
    ask: () => setStep((now) => (now.page === "current" ? { page: "questions", own: now.own, draft: {} } : now)),
    remove: () => setStep((now) => (now.page === "current" ? { page: "removing", own: now.own } : now)),
    back: () => setStep((now) => (now.own ? start(now.own) : now)),
    send: () => (step.page === "review" ? apply({
      ...scope, operation: step.own.kind === "answered" ? "edit" : step.own.kind === "withdrawn" ? "resend" : "send",
      expected: step.own.revision, ...step.answers,
    }) : Promise.resolve()),
    withdraw: () => (step.page === "removing"
      ? apply({ ...scope, operation: "withdraw", expected: step.own.revision }) : Promise.resolve()),
  };
}

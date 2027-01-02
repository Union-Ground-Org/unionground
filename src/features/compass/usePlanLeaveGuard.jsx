import { useEffect, useRef } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { goWithConsent } from "../../lib/navigationGuard.js";
import { useLeaveQuestion } from "../../lib/leaveQuestion.jsx";

/** Asks before a move that would end the screen holding a saved-plan draft.
 * Practice and an unauthorized planner never ask: nothing there can be saved.
 * `ends` says whether an in-app move closes this screen; a reload, a closed
 * tab and a sign-out always do. The question names the plan, and
 * names everything else unsaved with it. Render `question`.
 * @param {ReturnType<typeof import("./useActionPlanner.js").useActionPlanner>} planner
 * @param {boolean} real
 * @param {(move:{path?:string,scopeChange?:boolean})=>boolean} ends
 */
export function usePlanLeaveGuard({ work }, real, ends) {
  const { t } = useLang();
  const atRisk = Boolean(real && work.unsaved);
  const title = work.name.trim() || work.selected?.title;
  const name = title ? t("leave.quoted", { text: title }) : t("leave.newPlan");
  const { ask, asking, settle, question } = useLeaveQuestion();
  const latest = useRef({ ends, name, opening: work.opening, ask, settle });
  latest.current = { ends, name, opening: work.opening, ask, settle };
  useEffect(() => {
    if (!atRisk) return undefined;
    /** @param {Event} event */
    function holdMove(event) {
      // Opening a linked task has its own question in the plan.
      if (event.defaultPrevented || latest.current.opening.current) return;
      const move = /** @type {CustomEvent} */ (event).detail;
      if (event.type === "sg:before-navigate" && !latest.current.ends(move)) return;
      move.hold({ name: latest.current.name, ask: latest.current.ask, by: latest });
    }
    /** @param {BeforeUnloadEvent} event */
    function unload(event) { event.preventDefault(); event.returnValue = ""; }
    window.addEventListener("sg:before-navigate", holdMove);
    window.addEventListener("sg:before-sign-out", holdMove);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("sg:before-navigate", holdMove);
      window.removeEventListener("sg:before-sign-out", holdMove);
      window.removeEventListener("beforeunload", unload);
    };
  }, [atRisk]);
  // A save that was still running when the question opened may settle it.
  useEffect(() => {
    if (asking && !atRisk && asking.labels.length === 1) latest.current.settle();
  }, [asking, atRisk]);
  return {
    /** Runs `go` now, or after the person agrees to lose this draft. The
     * question names this one only, so another screen's work still asks.
     * @param {()=>unknown} go @param {()=>void} [stay] */
    leave: (go, stay) => atRisk ? ask([name], () => { void goWithConsent(go, latest); }, stay) : go(),
    question,
  };
}

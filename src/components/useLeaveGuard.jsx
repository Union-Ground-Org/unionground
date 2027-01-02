import { useEffect, useRef } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { useLeaveQuestion } from "../lib/leaveQuestion.jsx";

const always = () => true;
// Each request of a save ends by itself (sampleRequest.js), and a save may be a
// read and a write. Nobody is held longer than this, on a shared computer least
// of all: after it the page asks again.
export const SAVE_WAIT_LIMIT_MS = 60_000;
const pageOf = (path = "") => new URL(path, window.location.origin).pathname.replace(/\/+$/u, "") || "/";

/** Asks
 * in the app's own dialog before unsaved work is lost, at an in-app move, Back
 * and Forward, a change of hat or chapter and a pressed Sign out; a reload or
 * a closed tab gets the browser's own warning. Nothing is asked while `atRisk`
 * is false, or for a move that stays on the page (Back closing Compass on a
 * phone). Render `question`; `leave` asks for a move inside the page itself.
 * `during` runs the save of this work. Until its answer, at most a minute,
 * nothing is asked and nothing moves: the text can no longer be discarded, and
 * a refused save must find it still there. `onNotice` says so, and after the
 * answer the same press works or asks.
 * @param {{
 * atRisk: boolean, name: string, effect?: string,
 * onNotice?: (text: string) => void,
 * ends?: (move: {path?: string, scopeChange?: boolean}) => boolean,
 * }} work `name` is what the question quotes, `effect` replaces its sentence on
 * typed text, `ends` says whether an in-app move really ends this screen */
export function useLeaveGuard({ atRisk, name, effect, onNotice = () => {}, ends = always }) {
  const { t } = useLang();
  const { ask, asking, settle, question } = useLeaveQuestion({ effect });
  const label = t("leave.quoted", { text: name });
  const savingSince = useRef(0);
  // True while the work is being saved, and the person is told.
  const waits = () => {
    if (!savingSince.current || Date.now() - savingSince.current > SAVE_WAIT_LIMIT_MS) return false;
    onNotice(t("leave.stillSaving", { name: label }));
    return true;
  };
  const latest = useRef({ ends, label, ask, settle, waits });
  latest.current = { ends, label, ask, settle, waits };
  useEffect(() => {
    if (!atRisk) return undefined;
    const page = pageOf(window.location.pathname);
    /** @param {Event} event */
    function holdMove(event) {
      if (event.defaultPrevented) return;
      const move = /** @type {CustomEvent} */ (event).detail;
      if (event.type === "sg:before-navigate"
        && ((!move.scopeChange && pageOf(move.path) === page) || !latest.current.ends(move))) return;
      if (latest.current.waits()) event.preventDefault();
      else move.hold({ name: latest.current.label, ask: latest.current.ask, by: latest });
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
  // Work saved or typed back while its question is open has nothing to lose.
  useEffect(() => {
    if (asking && !atRisk && asking.labels.length === 1) latest.current.settle();
  }, [asking, atRisk]);
  return {
    /** Runs `go` now, or after the person agrees to lose this work. The person
     * stays on the page, so the yes covers nothing else: any other unsaved
     * work still asks when they leave.
     * @param {()=>unknown} go */
    leave: (go) => {
      if (!atRisk) return go();
      return waits() ? undefined : ask([label], go);
    },
    /** @template T @param {() => Promise<T>} save @returns {Promise<T>} */
    during: async (save) => {
      savingSince.current = Date.now();
      try { return await save(); } finally { savingSince.current = 0; }
    },
    question,
  };
}

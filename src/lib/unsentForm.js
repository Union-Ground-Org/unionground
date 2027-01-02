import { useEffect, useEffectEvent } from "react";

// A form a visitor without an account fills in. There is no person to
// keep the words for (keptDrafts.jsx keeps them per person, session and
// chapter), so they are kept nowhere: leaving the page asks first, and a yes
// drops them. Nothing is written to storage, the address or a log.

/** Whether anything was typed or ticked. The hidden trap field does not count.
 * @param {Record<string, any>} fields @param {Record<string, any>} empty */
export const typedInto = (fields, empty) => Object.keys(empty).some((name) => name !== "website"
  && (typeof fields[name] === "string" ? fields[name].trim() : fields[name]) !== empty[name]);

const page = () => window.location.pathname + window.location.search;
// A yes to the question lets the one move it was about through, also when the
// browser tells of it a moment later (Back). A new form starts without one.
let agreed = false;

/** Asks before the page is left while `typed` is true: a link, Back, a reload,
 * a closed tab. `question` opens the app's own dialog and names the form
 * (leaveQuestion.jsx), for a page that changes in place. Without it the browser
 * asks, as it does for a reload.
 * @param {boolean} typed
 * @param {{name:string,ask:(names:string[],go:()=>unknown,stay?:()=>void)=>void}} [question] */
export function useUnsentForm(typed, question) {
  const unload = useEffectEvent((event) => {
    event.preventDefault();
    event.returnValue = "";
  });
  const hold = useEffectEvent((event) => {
    if (!question) {
      event.preventDefault();
      window.location.assign(event.detail.path);
      return;
    }
    event.detail.hold({ name: question.name, ask: (names, go, stay) => question.ask(names, () => { agreed = true; return go(); }, stay) });
  });
  // Back and Forward inside this document have moved already when they are
  // told: the address is put back, and a yes repeats the move.
  const moved = useEffectEvent((event, here) => {
    if (agreed) { setTimeout(() => { agreed = false; }); return; }
    if (page() === here.page) return;
    const target = window.location.href;
    event.stopImmediatePropagation();
    window.history.pushState(here.state, "", here.href);
    if (question) question.ask([question.name], () => { agreed = true; window.history.back(); });
    else window.location.assign(target);
  });
  useEffect(() => {
    if (!typed) return undefined;
    agreed = false;
    const here = { page: page(), href: window.location.href, state: window.history.state };
    const back = (event) => moved(event, here);
    window.addEventListener("beforeunload", unload);
    window.addEventListener("sg:before-navigate", hold);
    // Before the page's own listeners, which would draw the other page.
    window.addEventListener("popstate", back, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("sg:before-navigate", hold);
      window.removeEventListener("popstate", back, true);
    };
  }, [typed]);
}

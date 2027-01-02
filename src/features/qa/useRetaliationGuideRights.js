import { useEffect, useRef, useState } from "react";
import { qaRetaliationGuide } from "./retaliationGuide.js";

// The pages that offer the rights guide's words on retaliation, other than the
// guide's own page: before a member acts, and in the Steward's
// meeting guide (AS2).
export const RETALIATION_GUIDE_VIEWS = Object.freeze(["actions", "cases", "memberSupport", "qa", "steward", "voting"]);

// Reads the guides through the member's loader. The loader keeps a failed read
// until it is told to retry, so without this the next page would be handed the
// same failure and no request would go out.
export async function readGuideRights(loader, resources) {
  loader.retryFailedResources(resources);
  return (await loader.loadRoute("rights"))?.rights ?? null;
}

// These pages' own loads do not read the rights guides, so a member who opened
// one directly (a link, a notice, a reload) had no guide link there. The guides
// are read beside the page, after it, once per page and member: a slow or
// failed read never holds the page back or replaces it, it only leaves the
// link out until the member opens another of these pages, which asks again.
// `load` answers the member's rights block or null (readGuideRights); `scope`
// names the member and organization it belongs to.
export function useRetaliationGuideRights({ rights = null, view, scope = null, load }) {
  const [held, setHeld] = useState(null);
  const latest = useRef(load);
  latest.current = load;
  const kept = held && held.scope === scope ? held.rights : null;
  const wanted = Boolean(scope) && RETALIATION_GUIDE_VIEWS.includes(view) && !kept && !qaRetaliationGuide(rights);
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    Promise.resolve().then(() => latest.current()).then((loaded) => {
      if (live && qaRetaliationGuide(loaded)) setHeld({ scope, rights: loaded });
    }, () => undefined); // swallow-ok: the page stands without the link, and the next page asks again.
    return () => { live = false; };
  }, [wanted, scope, view]);
  return qaRetaliationGuide(rights) || !kept ? rights : kept;
}

import { useCallback, useLayoutEffect, useRef } from "react";

// A notice that belongs to one person in one organization and chapter. A page hands it to work that can end after the person has moved on: a
// save that was stopped says so by the case's or the document's name. So the
// notice stays until it is dismissed, and neither a late one nor one still on
// screen is shown once the person, the organization or the chapter has changed.
// `scope` names those; `options` are the shown notice's own. `ofRole`: its button
// opens something only this role (`hat`) may open. With another role in the same
// scope the words stay and the button, which did nothing any more, goes.
export function useScopedNotice({ scope, setNotice, options, hat = null, notice = "" }) {
  const liveScope = useRef(scope);
  // Layout effects: the old page's late answer already meets the new scope, and a
  // notice that ended is gone before the page is painted, its button with it.
  useLayoutEffect(() => { liveScope.current = scope; }, [scope]);
  useLayoutEffect(() => {
    // The scope first: a notice of another chapter is never written back without its button.
    if (options?.scope !== undefined && options.scope !== scope) { setNotice(""); return; }
    if (options?.hat === undefined || options.hat === hat) return;
    const { hat: _hat, ofRole: _ofRole, ...rest } = options;
    setNotice(notice, null, rest);
  }, [hat, notice, options, scope, setNotice]);
  return useCallback((message, action = null, given) => {
    if (liveScope.current !== scope) return;
    const kept = given?.ofRole ? { ...given, hat } : given;
    setNotice(message, action, given?.failure || given?.stay || given?.ofRole ? { ...kept, scope } : kept);
  }, [hat, scope, setNotice]);
}

// area B: the person's own Home card order on the website.
//
// One read per Home load (open_my_home_layout). A move shows at once and is
// saved; when the save fails the order stays on screen, Home says so, and the
// person can try again or reset. "Back to the simple form" is only ever an
// offer: it resets on the person's answer, never by itself. Without an API
// (the fixture and demo previews) an order lives only while the page is open.
import { useCallback, useEffect, useRef, useState } from "react";

export function useHomeLayout(api) {
  const [state, setState] = useState({ order: null, offer: false, status: api ? "loading" : "ready", failed: null });
  const revision = useRef(0);
  useEffect(() => {
    if (!api) return undefined;
    let live = true;
    const request = ++revision.current;
    api.open().then(
      (value) => { if (live && request === revision.current) setState({ order: value.order, offer: value.offerSimpleForm, status: "ready", failed: null }); },
      // An unreadable order leaves the default on screen; moving a card still saves.
      () => { if (live && request === revision.current) setState((current) => ({ ...current, status: "ready" })); },
    );
    return () => { live = false; };
  }, [api]);

  const save = useCallback((order) => {
    const request = ++revision.current;
    setState((current) => ({ ...current, order, offer: false, failed: null, status: api ? "saving" : "ready" }));
    if (!api) return Promise.resolve(true);
    return api.save(order).then(
      (value) => {
        if (request === revision.current) setState((current) => ({ ...current, order: value?.order ?? order, status: "ready" }));
        return true;
      },
      () => {
        if (request === revision.current) setState((current) => ({ ...current, status: "ready", failed: "save" }));
        return false;
      },
    );
  }, [api]);

  const reset = useCallback(() => {
    const request = ++revision.current;
    if (!api) {
      setState({ order: null, offer: false, status: "ready", failed: null });
      return Promise.resolve(true);
    }
    setState((current) => ({ ...current, status: "saving" }));
    return api.reset().then(
      () => {
        if (request !== revision.current) return false;
        setState({ order: null, offer: false, status: "ready", failed: null });
        return true;
      },
      () => { if (request === revision.current) setState((current) => ({ ...current, status: "ready", failed: "reset" })); return false; },
    );
  }, [api]);

  return {
    order: state.order,
    customized: Boolean(state.order),
    offer: state.offer,
    saving: state.status === "saving",
    failed: state.failed,
    save,
    reset,
    retry: () => (state.failed === "reset" ? reset() : save(state.order)),
  };
}

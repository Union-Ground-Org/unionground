import { useEffect, useId, useSyncExternalStore } from "react";

// What the signed-in person may really do on the page on screen, as the
// page's own view decides it: a hat alone
// does not open a campaign writer, the coordination creator, organization
// admin controls or the security tools of a PIN sign-in. A view publishes
// its own capability checks here while it is mounted; a tool in the registry
// that `needs` one is listed only while the view says yes. A capability no
// view has answered counts as no, so the panel never promises a tool before
// the page has decided to show it. Each mounted view keeps its own layer;
// where two answer the same capability, a no wins.
const layers = new Map();
const listeners = new Set();
let access = Object.freeze({});

function rebuild() {
  const merged = {};
  for (const values of layers.values()) {
    for (const [key, value] of Object.entries(values)) merged[key] = key in merged ? merged[key] && value : value;
  }
  access = Object.freeze(merged);
  for (const listener of listeners) listener();
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => access;

export function useExplainerAccess() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

// Called by a view with its own checks, e.g. { campaignAuthoring: canAuthor }.
// An undefined value stays unanswered. The view's answers leave with it.
export function usePageExplainerAccess(values) {
  const layer = useId();
  const answered = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined).map(([key, value]) => [key, Boolean(value)]));
  const signature = JSON.stringify(answered);
  useEffect(() => {
    layers.set(layer, JSON.parse(signature));
    rebuild();
    return () => {
      layers.delete(layer);
      rebuild();
    };
  }, [layer, signature]);
}

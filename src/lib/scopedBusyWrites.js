import { useCallback, useLayoutEffect, useSyncExternalStore } from "react";
import { formDraftSessionGeneration } from "./formDraftSessions.js";

// Tooling ledger 230: a write in flight belongs to the record it
// was made for (a case, a chapter), not only to the component that was mounted
// when it started. Panels remount when the member leaves a record and comes
// back, so a record's in-flight write is held here, across mounts:
// - a hold is owned by one operation (its token): only that operation can
// clear it, so an older operation's settle never clears a newer one;
// - it ends when the write itself settles (commits or fails), never after a
// refresh or callback that follows, so a hung refresh cannot hold it;
// - a write that never answers releases it after HOLD_LIMIT_MS, so a
// returning mount always recovers;
// - holds belong to the authentication session as well as the api object
// (the steward and coordinator apis live for the whole page), so a
// sign-out or another sign-in never inherits them.
// The mounted panel keeps its own busy state for its refresh, as before.
export const HOLD_LIMIT_MS = 30_000;

const registries = new WeakMap();

// The shell ends the authentication session on every identity change,
// including sign-out and the next sign-in as the same member, and the form
// draft module carries that session's generation (src/lib/formDraftSessions.js).
function registryFor(owner) {
  const session = formDraftSessionGeneration();
  let registry = registries.get(owner);
  if (registry?.session !== session) {
    registry = { session, holds: new Map(), listeners: new Set(), completions: new Set() };
    registries.set(owner, registry);
  }
  return registry;
}

function notify(registry) {
  for (const listener of [...registry.listeners]) listener();
}

export function useScopedBusyWrites(owner, id, onCompleted = null) {
  const registry = registryFor(owner);
  // Only live, matching mounts receive an abandoned mount's
  // result. No outcomes or caller text are retained after delivery/unmount.
  useLayoutEffect(() => {
    if (!onCompleted) return undefined;
    const receive = (target, outcome) => { if (target === id) onCompleted(outcome); };
    registry.completions.add(receive);
    return () => { registry.completions.delete(receive); };
  }, [registry, id, onCompleted]);
  const subscribe = useCallback((listener) => {
    registry.listeners.add(listener);
    return () => { registry.listeners.delete(listener); };
  }, [registry]);
  const held = useSyncExternalStore(subscribe, () => registry.holds.get(id)?.key || "");
  // Takes the record's hold for one operation and returns a release that
  // clears only this hold. A caller acquires only after its busy check: the
  // held mark is a store value, so every mount of the record renders it
  // pending before the next press can reach that check.
  const acquire = useCallback((target, key) => {
    const hold = { key, timer: null };
    const release = (outcome = null) => {
      if (registry.holds.get(target) !== hold) return;
      clearTimeout(hold.timer);
      registry.holds.delete(target);
      notify(registry);
      // An expired/replaced hold or an earlier authentication session never
      // publishes over the newer operation. A normal release has no outcome.
      if (outcome && registry.session === formDraftSessionGeneration()) {
        for (const receive of [...registry.completions]) receive(target, outcome);
      }
    };
    hold.timer = setTimeout(release, HOLD_LIMIT_MS);
    registry.holds.set(target, hold);
    notify(registry);
    return release;
  }, [registry]);
  return { held, acquire };
}

import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { useBusyScope } from "../../lib/busyWrite.js";
import { formDraftSessionGeneration } from "../../lib/formDraftSessions.js";

const emptyDraft = { fields: null, member: null, query: "", unconfirmed: false, openedAt: null, busy: "" };

// Intake is the only subscriber: typing need not rerender the whole desk.
// A filing can settle while the intake page has no subscriber.
function createRetainedDraft() {
  let snapshot = emptyDraft;
  const listeners = new Set();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update(patch) {
      snapshot = { ...snapshot, ...patch };
      listeners.forEach((listener) => listener());
    },
    clear() { snapshot = emptyDraft; },
  };
}

// The owner stays mounted when a shell or route replaces the desk. Use the
// signed-in access scope, independent of presentation and the API wrapper.
export function useCaseIntakeDeskScope({ sessionGeneration, sessionLineage, userId, member, hat, chapterEpoch, mode, isAccessCurrent, blocked }) {
  const key = JSON.stringify([
    sessionGeneration, sessionLineage, userId, member?.id, member?.organizationId, member?.chapterId,
    member?.membershipStatus, hat, chapterEpoch, mode,
  ]);
  return useCaseIntakeScope(key, { isAccessCurrent, blocked });
}

export function useCaseIntakeScope(key, { isAccessCurrent, blocked = false, standalone = false, api } = {}) {
  // Standalone desks and forms have no App access scope. Treat an API swap
  // as a new activation there; App can rebuild its API for the same session.
  const session = standalone ? formDraftSessionGeneration() : null;
  const standaloneApi = standalone ? api : null;
  const scope = useMemo(() => ({ key, session, blocked, standaloneApi }), [key, session, blocked, standaloneApi]);
  const { generation } = useBusyScope(scope);
  const retainedDraft = useMemo(createRetainedDraft, [scope]);
  const committed = useRef(0);
  useLayoutEffect(() => {
    committed.current = generation;
    return () => {
      committed.current = 0;
      // Fence writes now. Let a StrictMode effect restart keep this same
      // activation; on a real scope change the new store is already blank.
      queueMicrotask(() => { if (committed.current !== generation) retainedDraft.clear(); });
    };
  }, [generation, retainedDraft]);
  const isScopeCurrent = useCallback(() => committed.current === generation && !blocked
    && (session === null || session === formDraftSessionGeneration())
    && (isAccessCurrent?.() ?? true), [generation, blocked, session, isAccessCurrent]);
  return { generation, isScopeCurrent, retainedDraft };
}

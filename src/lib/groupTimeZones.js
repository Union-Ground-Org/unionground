// The web shell's hold on each group's time zone. The model,
// the read and the setter are in groupTimeZoneModel.js, shared with native.
import { createContext, createElement, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { GroupTimeZoneError, personZoneFromGroups, personZoneInChapter, readGroupTimeZones, setGroupTimeZone, zoneForGroup } from "./groupTimeZoneModel.js";
import { EMPTY_GROUP_CLOCK, decideGroupClock, groupClockScopeKey, viewGroupClock } from "./groupClockDecision.js";
import { groupTimeZone, isTimeZone, UNSET_GROUP_TIME_ZONE } from "./zoneTime.js";
import { CHAPTER_SETUP_CHANGED_EVENT } from "./onboardingGuide.js";

export * from "./groupTimeZoneModel.js";

const GroupTimeZonesContext = createContext(null);

// One synchronous store per shell: every event (an identity change, a read or
// save answer, the setup event, a save start) reads and writes it at once, and
// React only renders it. The identity is applied while rendering, before any
// effect, so an answer that arrives between a render with a new identity and
// that render's effect is judged against the new identity. Reads are started
// only from effects and event handlers.
export function createGroupClockStore() {
  let state = EMPTY_GROUP_CLOCK;
  let view = null;
  let viewOf = null;
  const listeners = new Set();
  let io = null; // { reader, lifetime } while mounted
  let lastReader = null;
  // Each read's owner and whether its answer has arrived. An answer writes
  // the store only for its owner's attachment. A remount adopts a read still
  // on the wire instead of asking again (StrictMode replays the first effect).
  const inflight = new Map();
  const sentIn = new Map();
  // Each save's writer, fields and caller, until it is answered or dropped.
  const pendingSaves = new Map();
  function snapshot() {
    if (viewOf !== state) { viewOf = state; view = viewGroupClock(state); }
    return view;
  }
  function settleDropped() {
    for (const writeSeq of state.dropped) {
      state = decideGroupClock(state, { type: "droppedTold", writeSeq });
      const save = pendingSaves.get(writeSeq);
      pendingSaves.delete(writeSeq);
      // S5: a save never sent is told as a failed save is ("not saved").
      save?.reject(new GroupTimeZoneError({ message: "Time zone not saved: the page closed before it was sent" }));
    }
  }
  function startPendingWork() {
    settleDropped();
    if (!io?.reader) return;
    const { reader, lifetime } = io;
    for (const readSeq of state.outbox) {
      state = decideGroupClock(state, { type: "readStarted", readSeq });
      const request = { lifetime, settled: false };
      inflight.set(readSeq, request);
      void readGroupTimeZones(reader).then((result) => {
        request.settled = true;
        inflight.delete(readSeq);
        if (io?.lifetime !== request.lifetime) return;
        dispatch(result.readFailed ? { type: "readFail", readSeq } : { type: "readOk", readSeq, zones: result.zones });
      });
    }
    for (const writeSeq of state.sendOutbox) {
      state = decideGroupClock(state, { type: "saveSent", writeSeq });
      const save = pendingSaves.get(writeSeq);
      sentIn.set(writeSeq, lifetime);
      setGroupTimeZone(save.writer, save.fields).then((zones) => {
        pendingSaves.delete(writeSeq);
        if (io?.lifetime === lifetime) dispatch({ type: "saveOk", writeSeq, zones });
        save.resolve(zones);
      }, (error) => {
        pendingSaves.delete(writeSeq);
        if (io?.lifetime === lifetime) dispatch({ type: "saveFail", writeSeq });
        save.reject(error);
      });
    }
  }
  function dispatch(event) {
    const before = state;
    state = decideGroupClock(state, event);
    startPendingWork();
    if (state !== before) for (const listener of listeners) listener();
    return state;
  }
  return {
    get state() { return state; },
    // During render: no listener is told and no request is started.
    select(identity) { state = decideGroupClock(state, { type: "select", ...identity }); },
    dispatch,
    getSnapshot: snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    // A new attachment. A save left on the wire by an earlier attachment is
    // treated as failed (S3, S5); a read it left in flight is started again;
    // a new reader for the same selection reads again, as a setup change does.
    attach(reader) {
      const replaced = Boolean(lastReader && reader && lastReader !== reader);
      io = { reader, lifetime: {} };
      lastReader = reader;
      if (state.sending !== null && sentIn.get(state.sending) !== io.lifetime && !state.sendOutbox.includes(state.sending)) {
        dispatch({ type: "saveFail", writeSeq: state.sending });
        return;
      }
      const current = state.read && !state.outbox.includes(state.read.readSeq) ? inflight.get(state.read.readSeq) : null;
      // The same reader's read is still on the wire: this attachment owns it now.
      if (!replaced && current && !current.settled) {
        current.lifetime = io.lifetime;
        startPendingWork();
        return;
      }
      const orphaned = state.read && !state.outbox.includes(state.read.readSeq);
      if (replaced || orphaned) dispatch({ type: "setup" });
      else startPendingWork();
    },
    // S5: unsent saves are dropped and told; nothing else is written.
    detach() {
      io = null;
      if (state.queue.some((save) => !save.sent)) {
        state = decideGroupClock(state, { type: "detach" });
        settleDropped();
      }
    },
    flush: startPendingWork,
    save(writer, fields) {
      return new Promise((resolve, reject) => {
        // Known before the dispatch, which may send it at once.
        pendingSaves.set(state.nextWriteSeq, { writer, fields, resolve, reject });
        dispatch({ type: "saveStart", touched: { chapterId: fields?.chapterId ?? null, unitId: fields?.unitId ?? null } });
      });
    },
  };
}

export function useGroupTimeZonesState({ reader, writer, userId, organizationId, chapterId = null, sessionKey = null }) {
  const [store] = useState(createGroupClockStore);
  const scopeKey = groupClockScopeKey({ sessionKey, userId, organizationId });
  store.select({ scopeKey, chapterId, active: Boolean(reader && userId && organizationId) });
  const view = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  // Reads asked for by this render's identity start after it commits.
  useEffect(() => { store.flush(); });
  useEffect(() => {
    store.attach(reader);
    return () => store.detach();
  }, [store, reader]);
  useEffect(() => {
    if (!reader || !userId || !organizationId) return undefined;
    const reload = () => store.dispatch({ type: "setup" });
    // S3: returning to the window reads again while a failed save waits, and
    // once zones are released also for a change made in another tab.
    const retry = () => store.dispatch({ type: "focus" });
    window.addEventListener(CHAPTER_SETUP_CHANGED_EVENT, reload);
    window.addEventListener("focus", retry);
    return () => {
      window.removeEventListener(CHAPTER_SETUP_CHANGED_EVENT, reload);
      window.removeEventListener("focus", retry);
    };
  }, [store, reader, userId, organizationId]);

  return useMemo(() => {
    if (!userId) return null;
    return {
      ...view,
      update: (fields) => store.save(writer, fields),
      retry: () => store.dispatch({ type: "retry" }),
    };
  }, [userId, view, store, writer]);
}

// value: { zones, ready, readFailed, update } from the shell; null in the fixture demo
// and before sign-in.
export function GroupTimeZonesProvider({ value, children }) {
  return createElement(GroupTimeZonesContext.Provider, { value }, children);
}

export function useGroupTimeZones() {
  return useContext(GroupTimeZonesContext);
}

// The zone of the group an item belongs to, for screens that draw a clock.
export function useGroupTimeZone(group) {
  return zoneForGroup(useContext(GroupTimeZonesContext)?.zones, group);
}

export function usePersonTimeZone() {
  return viewerTimeZone(useContext(GroupTimeZonesContext)?.zones);
}

// The clock a reader sees moments on: that of the chapter they have
// open, else their own group's, as the server names it. For another chapter of
// theirs (Civic has its own picker) it is the one the server lists for it.
export function viewerTimeZone(zones, chapterId = null) {
  if (!chapterId) return zones?.openChapterId ? viewerTimeZone(zones, zones.openChapterId) : personZoneFromGroups(zones);
  const memberClock = zones?.released ? zones.memberClock : null;
  return memberClock?.chapterId === chapterId ? groupTimeZone(memberClock.timeZone)
    : groupTimeZone(personZoneInChapter(zones, chapterId) ?? zoneForGroup(zones, { chapterId }));
}

export function useViewerTimeZone(chapterId = null) {
  return viewerTimeZone(useContext(GroupTimeZonesContext)?.zones, chapterId);
}

// The zone of the group an item names: its own stored zone, else its chapter's
// (`null` is the whole organization). Null when the item names neither, or
// while the zones are held, so only the reader's own clock is printed.
export function itemTimeZone(zones, item) {
  if (!zones?.released || !item) return null;
  if (item.timeZone) return groupTimeZone(item.timeZone);
  return item.chapterId === undefined ? null : zoneForGroup(zones, { chapterId: item.chapterId, unitId: item.unitId ?? null });
}

// False while the shell is still reading the zones, so a screen that stores a
// group's date (not only draws one) can wait for the real zone.
export function useGroupTimeZonesReady() {
  return useContext(GroupTimeZonesContext)?.ready !== false;
}

// Whether the clock on the screen is the group's own, or only the fallback of a
// read that has not answered or failed. The fixture demo has no read.
export function groupClockKnown(clock) {
  return !clock || (clock.ready !== false && !(clock.readFailed && !clock.acknowledgedTable));
}

// Display fallbacks are not authority to write. A null provider is the
// fixture demo; an inactive signed-in selection has no clock answer.
function entryZone(clock, zoneOf) {
  if (!clock) return UNSET_GROUP_TIME_ZONE;
  if (clock.clockActive === false || clock.ready !== true || (clock.readFailed && !clock.acknowledgedTable)) return null;
  const { zones } = clock;
  if (zones?.released === false) return UNSET_GROUP_TIME_ZONE;
  if (zones?.released !== true) return null;
  const zone = zoneOf(zones);
  return isTimeZone(zone) ? zone : null;
}

export function groupEntryZone(clock, chapter = null) {
  return entryZone(clock, (zones) => (chapter
    ? zones.chapters?.find((row) => row.chapterId === chapter.chapterId)?.timeZone
    : zones.organization?.timeZone));
}

// For what belongs to the person, such as a reminder: their home group's clock.
export function usePersonEntryZone() {
  return entryZone(useGroupTimeZones(), (zones) => zones.personTimeZone);
}

export function useGroupEntryZone(group) {
  return groupEntryZone(useGroupTimeZones(), group);
}

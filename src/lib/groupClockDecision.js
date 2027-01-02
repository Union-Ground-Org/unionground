// The web shell's group clock as one pure decision (rules S1 to S5: the store fails closed).
//
// Two answers with different owners live here:
// - the group TABLE (the organization's, chapters' and units' zones) belongs
// to the scope: the sign-in, the account and the organization. Reads and
// acknowledged saves write it; a chapter switch never discards it or a save.
// - the MEMBER CLOCK (the zone of the member's lowest group) belongs to the
// chapter they have open; only an ok read for that chapter in this scope
// supplies it. The person zone inside the table is the same fact, so a
// chapter switch drops it until the new chapter's read answers.
// Another tab can switch the person to another chapter: an answer that
// names that one brings its table and never its clock. Where that answer
// lists the person's clock for this chapter, it is used; else the clock
// read here before stays, and the store asks once more.
// What the server works out by itself runs on the clock of the chapter open
// there: the next repeat of a personal reminder, and booking hours or quiet
// hours saved with no zone. When that is not this tab's, the table carries
// it as `homeTimeZone`, and those three forms name it.
//
// When the store cannot prove which table is current, it is not ready, so the
// event form sends nothing: a briefly blocked form is acceptable, a meeting at
// the wrong hour is not.
//
// `decideGroupClock(state, event)` returns the next state and never performs
// IO: reads to start are in `state.outbox`, saves to send in
// `state.sendOutbox`, saves dropped unsent in `state.dropped`.
// `viewGroupClock(state)` is what the screens draw.
import { HELD_GROUP_TIME_ZONES, personZoneInChapter } from "./groupTimeZoneModel.js";

export const EMPTY_GROUP_CLOCK = Object.freeze({
  scopeKey: null,
  chapterId: null,
  active: false,
  selectionSeq: 0,
  nextReadSeq: 1,
  nextWriteSeq: 1,
  table: null,
  memberClock: null,
  read: null,
  answered: false,
  readFailed: false,
  // S1: this scope's saves in start order (unsent, or the one on the wire).
  queue: Object.freeze([]),
  // S1: the one save of this browser on the wire, kept across a scope change.
  sending: null,
  // S3: a failed save awaiting a read that started after it and succeeds.
  failure: null,
  // S4: save events (send, acknowledgment, failure) in this scope.
  saveEpoch: 0,
  outbox: Object.freeze([]),
  sendOutbox: Object.freeze([]),
  dropped: Object.freeze([]),
});

export function groupClockScopeKey({ sessionKey = null, userId = null, organizationId = null } = {}) {
  return userId ? `${sessionKey ?? ""}\u0000${userId}\u0000${organizationId ?? ""}` : null;
}

// An answer as the table of this selection: `own` is the person's clock in the
// chapter open here, and a different one the answer gave is their home's.
function tableFrom(zones, own) {
  if (!zones?.released) return zones;
  const { memberClock: _memberClock, personChapterId: _personChapterId, personTimeZone, ...table } = zones;
  return {
    ...table,
    ...(own ? { personTimeZone: own } : {}),
    ...(personTimeZone && personTimeZone !== own ? { homeTimeZone: personTimeZone } : {}),
  };
}

// The person's zone was read for the chapter open then.
function withoutPersonZone(table) {
  if (!table?.personTimeZone && !table?.homeTimeZone) return table;
  const { personTimeZone: _personTimeZone, homeTimeZone: _homeTimeZone, ...rest } = table;
  return rest;
}

// The chapter the person's clock in an answer belongs to; undefined when the
// answer does not say (an older server and no unit clock, or held).
function namedChapter(zones) {
  return zones.personChapterId !== undefined ? zones.personChapterId : zones.memberClock?.chapterId;
}

function startRead(state, kind) {
  if (!state.active) return state;
  const readSeq = state.nextReadSeq;
  return {
    ...state,
    nextReadSeq: readSeq + 1,
    read: { readSeq, kind, saveEpoch: state.saveEpoch },
    outbox: [...state.outbox, readSeq],
  };
}

// A read repeated because a save overtook it owes a full answer.
function restartKind(read) {
  return read.kind === "again" ? "refresh" : read.kind;
}

// S1: send the next queued save when nothing is on the wire and no failure
// waits for reconciliation.
function sendNext(state) {
  if (state.sending !== null || state.failure) return state;
  const next = state.queue.find((save) => !save.sent);
  if (!next) return state;
  return {
    ...state,
    sending: next.writeSeq,
    saveEpoch: state.saveEpoch + 1,
    queue: state.queue.map((save) => (save === next ? { ...save, sent: true } : save)),
    sendOutbox: [...state.sendOutbox, next.writeSeq],
  };
}

// Whether a save's target can change a member clock read for `chapterId`:
// the organization's zone, that chapter's, or one of its units (a unit the
// table does not know counts as touching, to be safe).
function saveTouches(state, touched, chapterId) {
  const savedChapter = touched?.chapterId ?? null;
  const unitId = touched?.unitId ?? null;
  if (!savedChapter && !unitId) return true;
  if (savedChapter && savedChapter === chapterId) return true;
  if (unitId) {
    const unit = (state.table?.units ?? []).find((row) => row.unitId === unitId);
    return !unit || unit.chapterId === chapterId;
  }
  return false;
}

export function decideGroupClock(state = EMPTY_GROUP_CLOCK, event) {
  switch (event?.type) {
    // A prop change. A new scope starts empty and drops its predecessor's
    // unsent saves (S5); the save on the wire stays on the wire. A new chapter
    // in the same scope keeps the table, the queue and any failure. Each is
    // its own selection.
    case "select": {
      const scopeKey = event.scopeKey ?? null;
      const chapterId = event.chapterId ?? null;
      const active = Boolean(event.active && scopeKey);
      if (scopeKey === state.scopeKey && chapterId === state.chapterId && active === state.active) return state;
      const sameScope = scopeKey === state.scopeKey && scopeKey !== null;
      const base = sameScope ? state : {
        ...EMPTY_GROUP_CLOCK,
        nextReadSeq: state.nextReadSeq,
        nextWriteSeq: state.nextWriteSeq,
        sending: state.sending,
        sendOutbox: state.sendOutbox,
        dropped: [...state.dropped, ...state.queue.filter((save) => !save.sent).map((save) => save.writeSeq)],
      };
      return startRead({
        ...base,
        table: chapterId === state.chapterId ? base.table : withoutPersonZone(base.table),
        scopeKey,
        chapterId,
        active,
        selectionSeq: state.selectionSeq + 1,
        acknowledgedTable: false,
        read: null,
        answered: false,
        readFailed: false,
      }, "select");
    }
    case "readStarted":
      return { ...state, outbox: state.outbox.filter((readSeq) => readSeq !== event.readSeq) };
    case "saveSent":
      return { ...state, sendOutbox: state.sendOutbox.filter((writeSeq) => writeSeq !== event.writeSeq) };
    case "droppedTold":
      return { ...state, dropped: state.dropped.filter((writeSeq) => writeSeq !== event.writeSeq) };
    case "readOk": {
      if (state.read?.readSeq !== event.readSeq) return state;
      // S4: a save was sent, acknowledged or failed while this read was in
      // flight; its answer proves nothing, so it is read again.
      if (state.read.saveEpoch < state.saveEpoch) return startRead(state, restartKind(state.read));
      const zones = event.zones ?? HELD_GROUP_TIME_ZONES;
      const named = namedChapter(zones);
      // Another tab's chapter: its clock is not this one's.
      const foreign = Boolean(state.chapterId) && named !== undefined && named !== state.chapterId;
      const listed = foreign ? personZoneInChapter(zones, state.chapterId) : null;
      const earlier = state.memberClock?.chapterId === state.chapterId ? state.memberClock.timeZone : state.table?.personTimeZone;
      // The server's person zone also knows a group below the unit, or
      // beside it, which its unit clock does not.
      const own = foreign ? listed ?? earlier : zones.personTimeZone ?? zones.memberClock?.timeZone;
      const answered = {
        ...state,
        table: tableFrom(zones, foreign ? own : zones.personTimeZone),
        acknowledgedTable: false,
        memberClock: own && state.chapterId && named !== undefined
          ? { chapterId: state.chapterId, timeZone: own, selectionSeq: state.selectionSeq }
          : null,
        read: null,
        answered: true,
        readFailed: false,
      };
      // S3: a read that started after the failure and succeeds reconciles it.
      const settled = state.failure && event.readSeq >= state.failure.afterReadSeq ? sendNext({ ...answered, failure: null }) : answered;
      // Asked once more, never in a circle: the chapter may stay another's.
      return foreign && !listed && state.read.kind !== "again" ? startRead(settled, "again") : settled;
    }
    // A failed read answers the selection and leaves the table and the member
    // clock as they were. It cannot reconcile a failed save (S3). One that
    // started before a later save event is read again, as a stale answer is
    // (S4), so the first read after an acknowledgment resolves the member clock.
    case "readFail": {
      if (state.read?.readSeq !== event.readSeq) return state;
      if (state.read.saveEpoch < state.saveEpoch) return startRead(state, restartKind(state.read));
      // The answer before it was good and stands.
      if (state.read.kind === "again") return { ...state, read: null };
      return { ...state, read: null, answered: true, readFailed: true };
    }
    // The setup event, or retrying after a failed save or a failed read.
    case "setup":
      return startRead(state, "setup");
    case "retry":
      return (state.failure || state.readFailed) && !state.read ? startRead(state, "setup") : state;
    // The window came back: another tab may have changed a zone since. While
    // zones are held there is nothing to change, so nothing is asked.
    case "focus":
      if (state.failure || state.readFailed) return decideGroupClock(state, { type: "retry" });
      return state.table?.released && state.answered && !state.read ? startRead(state, "refresh") : state;
    case "saveStart": {
      const writeSeq = state.nextWriteSeq;
      const queued = {
        ...state,
        nextWriteSeq: writeSeq + 1,
        queue: [...state.queue, { writeSeq, scopeKey: state.scopeKey, touched: event.touched ?? {}, sent: false }],
      };
      return sendNext(queued);
    }
    case "saveOk": {
      if (event.writeSeq !== state.sending) return state;
      const inScope = state.queue.some((save) => save.writeSeq === event.writeSeq);
      if (!inScope) return sendNext({ ...state, sending: null });
      const save = state.queue.find((row) => row.writeSeq === event.writeSeq);
      // S4: the acknowledged setter payload replaces the table; under S1 no
      // other save of this browser is in flight.
      const applied = {
        ...state,
        sending: null,
        queue: state.queue.filter((row) => row !== save),
        saveEpoch: state.saveEpoch + 1,
        // The person zone in a setter's payload is that of the chapter open on
        // the server when it was built, which need not be this one. The
        // one read for the open chapter stays, unless the save could have
        // changed it; then that chapter is read again below.
        table: tableFrom(event.zones, saveTouches(state, save.touched, state.chapterId) ? null : state.table?.personTimeZone),
        // The setter confirmed the group table for this selection. A
        // failed member-clock refresh does not invalidate that table.
        acknowledgedTable: event.zones?.released === true,
      };
      // The setter answers no member clock: a stored member
      // clock the save could have changed is dropped, and the open chapter is
      // read again when it could have changed, or has no answer yet.
      const stored = state.memberClock;
      const dropped = stored && saveTouches(state, save.touched, stored.chapterId) ? { ...applied, memberClock: null } : applied;
      const reread = (saveTouches(state, save.touched, state.chapterId) || !state.answered) && !state.read;
      return sendNext(reread ? startRead(dropped, "refresh") : dropped);
    }
    // S3: a failed reply does not say whether the write committed. It is not
    // a settlement: a read that starts after it must succeed first.
    case "saveFail": {
      if (event.writeSeq !== state.sending) return state;
      const inScope = state.queue.some((save) => save.writeSeq === event.writeSeq);
      if (!inScope) return sendNext({ ...state, sending: null });
      const failed = {
        ...state,
        sending: null,
        queue: state.queue.filter((row) => row.writeSeq !== event.writeSeq),
        saveEpoch: state.saveEpoch + 1,
        failure: { writeSeq: event.writeSeq, afterReadSeq: state.nextReadSeq },
      };
      return startRead(failed, "recover");
    }
    // S5: the attachment died. Unsent saves are dropped; the save on the wire
    // is treated as failed when the store is attached again.
    case "detach":
      return {
        ...state,
        queue: state.queue.filter((save) => save.sent),
        dropped: [...state.dropped, ...state.queue.filter((save) => !save.sent).map((save) => save.writeSeq)],
      };
    default:
      return state;
  }
}

// What the screens draw: the scope's table with its member clock only for the
// chapter it was read for. Ready once the current selection's own read has
// answered and nothing of this browser's is unsettled (S2, S3); a refresh or
// setup read never takes that back.
export function viewGroupClock(state) {
  const table = state.table ?? HELD_GROUP_TIME_ZONES;
  const memberClock = state.memberClock && state.memberClock.chapterId === state.chapterId
    ? { chapterId: state.memberClock.chapterId, timeZone: state.memberClock.timeZone } : null;
  const openChapter = table.released && !table.personTimeZone && state.chapterId ? { openChapterId: state.chapterId } : null;
  return {
    clockActive: state.active,
    acknowledgedTable: Boolean(state.acknowledgedTable),
    // With no person zone, a reader's own times follow the chapter they have open.
    zones: memberClock || openChapter ? { ...table, ...(memberClock ? { memberClock } : {}), ...openChapter } : table,
    ready: !state.active || (state.answered && state.queue.length === 0 && !state.failure),
    readFailed: Boolean(state.answered && state.readFailed),
  };
}

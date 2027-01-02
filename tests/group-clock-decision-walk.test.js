import { describe, expect, it } from "vitest";
import { EMPTY_GROUP_CLOCK, decideGroupClock, groupClockScopeKey, viewGroupClock } from "../src/lib/groupClockDecision.js";
import { normalizeGroupTimeZones } from "../src/lib/groupTimeZoneModel.js";

// #9530, design note DESIGN-GROUP-CLOCK.md with the last round's rules S1 to
// S5 (the store fails closed): every sequence of shell and server events up to
// DEPTH long. This browser's saves are sent by the model (S1: one at a time)
// and commit only after they are sent; another browser may commit at any
// time. A read answers with the server as it is when it answers, or as it was
// when it started, so it can land before or after any commit. A save's reply
// comes after its commit; a failure at any time (before the commit it never
// commits). Every answer is tagged with the scope that asked and the server
// version it saw.

const DEPTH = 7;
const CHAPTERS = ["la", "chi", "den"];

function payload(scopeId, version, chapterId, { member = true } = {}) {
  const tag = `s${scopeId}v${version}`;
  return normalizeGroupTimeZones({
    released: true,
    organization: { timeZone: `Org/${tag}`, confirmed: true, confirmedAt: tag, canChange: true },
    chapters: CHAPTERS.map((id) => ({ chapterId: id, name: id, ownTimeZone: null, timeZone: `Chapter/${id}/${tag}` })),
    units: CHAPTERS.map((id) => ({ unitId: `unit-${id}`, chapterId: id, name: id, ownTimeZone: null, timeZone: `Unit/${id}/${tag}` })),
    ...(member ? { memberClock: { chapterId, timeZone: `Unit/${chapterId}/${tag}` } } : {}),
  });
}

const tagOf = (zones) => zones?.organization?.confirmedAt ?? null;
const versionOf = (tag) => (tag ? Number(tag.split("v")[1]) : -1);
const scopeOf = (tag) => (tag ? Number(tag.slice(1).split("v")[0]) : -1);

function freshWorld() {
  return {
    model: EMPTY_GROUP_CLOCK,
    scopeId: 1, chapter: "la",
    server: 0,
    reads: [], // started reads: { readSeq, scopeId, chapter, startVersion, eventsAtStart }
    saves: [], // this browser's saves: { writeSeq, scopeId, touched, sent, committed, version }
    lastStartedRead: null,
    // The harness's own record, kept apart from the model.
    saveEvents: 0, // sends, acknowledgments and failures in this scope
    unsettled: new Set(), // this scope's saves not yet settled
    failedAt: null, // S3: the read number after which a read may reconcile a failure
    floor: -1, // the version of this browser's last settled save in this scope
    touched: {},
    answered: false,
    hasTable: false,
    plain: true, // no save in this selection yet
  };
}

function bookStarts(world, decide) {
  let { model } = world;
  const reads = [...world.reads];
  let { lastStartedRead, saveEvents } = world;
  let saves = world.saves;
  for (const readSeq of model.outbox) {
    model = decide(model, { type: "readStarted", readSeq });
    reads.push({ readSeq, scopeId: world.scopeId, chapter: world.chapter, startVersion: world.server, eventsAtStart: saveEvents });
    lastStartedRead = readSeq;
  }
  for (const writeSeq of model.sendOutbox) {
    model = decide(model, { type: "saveSent", writeSeq });
    saves = saves.map((save) => (save.writeSeq === writeSeq ? { ...save, sent: true } : save));
    if (saves.find((save) => save.writeSeq === writeSeq)?.scopeId === world.scopeId) saveEvents += 1;
  }
  for (const writeSeq of model.dropped) {
    model = decide(model, { type: "droppedTold", writeSeq });
    saves = saves.filter((save) => save.writeSeq !== writeSeq);
  }
  return { ...world, model, reads, saves, lastStartedRead, saveEvents };
}

function select(world, decide, scopeKeyOf, change) {
  const next = { ...world, ...change, unsettled: new Set(world.unsettled) };
  const scopeKey = scopeKeyOf({ sessionKey: next.scopeId, userId: "member", organizationId: "org" });
  next.model = decide(world.model, { type: "select", scopeKey, chapterId: next.chapter, active: true });
  if (change.scopeId !== undefined && change.scopeId !== world.scopeId) {
    Object.assign(next, { saveEvents: 0, unsettled: new Set(), failedAt: null, floor: -1, touched: {}, hasTable: false });
  }
  next.answered = false;
  next.plain = next.unsettled.size === 0 && next.failedAt === null;
  return bookStarts(next, decide);
}

function events(world) {
  const list = [];
  for (const chapter of CHAPTERS) if (chapter !== world.chapter) list.push({ kind: "select", chapter });
  list.push({ kind: "relog" }, { kind: "setup" }, { kind: "retry" }, { kind: "foreign" });
  list.push({ kind: "save", touched: { chapterId: "chi" } }, { kind: "save", touched: {} });
  for (const save of world.saves) if (save.sent && !save.committed) list.push({ kind: "commit", writeSeq: save.writeSeq });
  for (const read of world.reads) {
    list.push({ kind: "read", readSeq: read.readSeq, ok: "now" });
    if (read.startVersion !== world.server) list.push({ kind: "read", readSeq: read.readSeq, ok: "start" });
    list.push({ kind: "read", readSeq: read.readSeq, ok: false });
  }
  for (const save of world.saves) {
    if (!save.sent) continue;
    if (save.committed) list.push({ kind: "saveAnswer", writeSeq: save.writeSeq, ok: true });
    list.push({ kind: "saveAnswer", writeSeq: save.writeSeq, ok: false });
  }
  return list;
}

function apply(world, event, decide, scopeKeyOf) {
  switch (event.kind) {
    case "select": return select(world, decide, scopeKeyOf, { chapter: event.chapter });
    case "relog": return select(world, decide, scopeKeyOf, { scopeId: world.scopeId + 1, chapter: "la" });
    case "setup": return bookStarts({ ...world, model: decide(world.model, { type: "setup" }) }, decide);
    case "retry": return bookStarts({ ...world, model: decide(world.model, { type: "retry" }) }, decide);
    case "foreign": return { ...world, server: world.server + 1 };
    case "save": {
      const model = decide(world.model, { type: "saveStart", touched: event.touched });
      const writeSeq = model.nextWriteSeq - 1;
      const unsettled = new Set(world.unsettled).add(writeSeq);
      const saves = [...world.saves, { writeSeq, scopeId: world.scopeId, touched: event.touched, sent: false, committed: false, version: null }];
      return bookStarts({ ...world, model, saves, unsettled, plain: false }, decide);
    }
    case "commit": {
      const server = world.server + 1;
      return { ...world, server, saves: world.saves.map((save) => (save.writeSeq === event.writeSeq ? { ...save, committed: true, version: server } : save)) };
    }
    case "read": {
      const read = world.reads.find((row) => row.readSeq === event.readSeq);
      const seen = event.ok === "start" ? read.startVersion : world.server;
      const model = decide(world.model, event.ok
        ? { type: "readOk", readSeq: read.readSeq, zones: payload(read.scopeId, seen, read.chapter) }
        : { type: "readFail", readSeq: read.readSeq });
      return bookStarts({ ...world, model, reads: world.reads.filter((row) => row !== read), lastSeen: seen }, decide);
    }
    case "saveAnswer": {
      const save = world.saves.find((row) => row.writeSeq === event.writeSeq);
      const model = decide(world.model, event.ok
        ? { type: "saveOk", writeSeq: save.writeSeq, zones: payload(save.scopeId, save.version, world.chapter, { member: false }) }
        : { type: "saveFail", writeSeq: save.writeSeq });
      // An acknowledgment or failure in this scope is a save event before any
      // read it brings starts.
      const saveEvents = world.saveEvents + (save.scopeId === world.scopeId ? 1 : 0);
      return bookStarts({ ...world, model, saveEvents, saves: world.saves.filter((row) => row !== save) }, decide);
    }
    default: throw new Error(event.kind);
  }
}

// The harness's spec, from the rules (not from the model's fields), then the invariants.
function check(before, event, after, view, prevView) {
  const fail = (rule) => { throw Object.assign(new Error(`${rule} after ${JSON.stringify(event)}`), { rule }); };
  const read = event.kind === "read" ? before.reads.find((row) => row.readSeq === event.readSeq) : null;
  const save = event.kind === "saveAnswer" ? before.saves.find((row) => row.writeSeq === event.writeSeq) : null;
  const currentRead = Boolean(read && read.readSeq === before.lastStartedRead && read.scopeId === before.scopeId);
  const inScopeSave = Boolean(save && save.scopeId === before.scopeId);
  const late = (read && !currentRead) || (save && !inScopeSave);
  // Spec bookkeeping.
  if (inScopeSave) {
    after.unsettled = new Set(after.unsettled);
    after.unsettled.delete(save.writeSeq);
    if (event.ok) {
      after.floor = Math.max(after.floor, save.version);
      after.touched = { ...after.touched };
      for (const chapter of CHAPTERS) {
        if (!save.touched.chapterId || save.touched.chapterId === chapter) after.touched[chapter] = Math.max(after.touched[chapter] ?? -1, save.version);
      }
      after.hasTable = true;
    } else {
      // S3: reconciled only by a read that starts after this failure and succeeds.
      after.failedAt = before.model.nextReadSeq; // the first read number given after the failure
      if (save.committed) after.floor = Math.max(after.floor, save.version);
    }
  }
  if (currentRead) {
    const stale = read.eventsAtStart < before.saveEvents;
    if (event.ok && !stale) {
      after.answered = true;
      after.hasTable = true;
      if (before.failedAt !== null && read.readSeq >= before.failedAt) after.failedAt = null;
    }
    if (!event.ok && !stale) after.answered = true;
  }
  const settled = after.unsettled.size === 0 && after.failedAt === null;
  const expectReady = after.answered && settled;
  // I1 scope fence.
  const tag = tagOf(view.zones);
  if (tag && scopeOf(tag) !== after.scopeId) fail("I1 another scope's table");
  if (view.zones.memberClock && !view.zones.memberClock.timeZone.includes(`/s${after.scopeId}v`)) fail("I1 another scope's member clock");
  // I2 member clock: only for the open chapter, never older than a settled save that could change it.
  const clock = view.zones.memberClock;
  if (clock) {
    if (clock.chapterId !== after.chapter) fail("I2 member clock of another campaign");
    if (versionOf(clock.timeZone.split("/")[2]) < (after.touched[after.chapter] ?? -1)) fail("I2 member clock older than a save that touched it");
  }
  // I3′ ready exactly when the selection has its answer and nothing of this
  // browser's is unsettled (S2, S3). A plain selection is ready after its
  // first answer with no extra read.
  if (view.ready !== expectReady) fail(`I3 ready should be ${expectReady}`);
  // I4′ when ready, the table is no older than this browser's last settled save.
  if (view.ready && after.floor >= 0 && versionOf(tag) < after.floor) fail("I4 ready on a table older than the last settled save");
  // I5 no Eastern fallback once this scope has a table.
  if (after.hasTable && view.zones.released !== true) fail("I5 the table was dropped");
  // I6 a late answer changes nothing a screen can see.
  if (late && JSON.stringify(view) !== JSON.stringify(prevView)) fail("I6 a late answer changed the view");
  // I7 never two of this browser's saves on the wire.
  if (after.saves.filter((row) => row.sent).length > 1) fail("I7 two saves on the wire");
  // Progress: not ready means something can still happen (a read or a send in
  // flight, or a failed recovery read waiting for a retry with readFailed shown).
  if (!view.ready) {
    const inFlight = after.reads.some((row) => row.readSeq === after.lastStartedRead && row.scopeId === after.scopeId) || after.saves.some((row) => row.sent); // any of this browser's sends, even an earlier sign-in's: its reply frees the wire
    if (!inFlight && !(after.failedAt !== null && view.readFailed)) fail("I3 stuck: not ready with nothing in flight");
  }
}

export function walkGroupClock({ decide = decideGroupClock, view = viewGroupClock, scopeKeyOf = groupClockScopeKey, depth = DEPTH } = {}) {
  let paths = 0;
  const start = select(freshWorld(), decide, scopeKeyOf, { chapter: "la" });
  function step(world, prevView, remaining, path) {
    if (remaining === 0) { paths += 1; return; }
    for (const event of events(world)) {
      const after = apply(world, event, decide, scopeKeyOf);
      const nextView = view(after.model);
      try {
        check(world, event, after, nextView, prevView);
      } catch (error) {
        error.message = `${error.message}\npath: ${[...path, event].map((e) => JSON.stringify(e)).join(" → ")}`;
        throw error;
      }
      step(after, nextView, remaining - 1, [...path, event]);
    }
  }
  step(start, view(start.model), depth, []);
  return paths;
}

function firstViolation(options) {
  try { walkGroupClock({ depth: 6, ...options }); return null; } catch (error) { return error.rule ?? error.message; }
}

describe("group clock decision walk", () => {
  it(`holds every invariant on every path up to ${DEPTH} events`, () => {
    const paths = walkGroupClock();
    console.info(`group clock walk: ${paths} paths of ${DEPTH} events`);
    expect(paths).toBeGreaterThan(100_000);
  }, 600_000);

  const MUTATIONS = {
    "S1 off: a save is sent while another is on the wire": {
      decide: (state, event) => {
        const next = decideGroupClock(event.type === "saveStart" ? { ...state, sending: null } : state, event);
        return event.type === "saveStart" && state.sending !== null ? { ...next, sending: state.sending } : next;
      },
    },
    "S2 off: ready while a save is unsettled": {
      view: (state) => ({ ...viewGroupClock(state), ready: !state.active || (state.answered && !state.failure) }),
    },
    "S3 off: a failed save settles at once": {
      decide: (state, event) => {
        const next = decideGroupClock(state, event);
        return event.type === "saveFail" && next.failure ? { ...next, failure: null } : next;
      },
    },
    // #12307: the read already in flight when the
    // save fails is kept and allowed to settle the failure.
    "S3 off: the read in flight at the failure settles it": {
      decide: (state, event) => {
        if (event.type === "saveFail" && event.writeSeq === state.sending && state.read && state.queue.some((save) => save.writeSeq === event.writeSeq)) {
          const failed = decideGroupClock(state, event);
          return { ...failed, read: { ...state.read, saveEpoch: failed.saveEpoch }, outbox: state.outbox, nextReadSeq: state.nextReadSeq, failure: { ...failed.failure, afterReadSeq: state.read.readSeq } };
        }
        return decideGroupClock(state, event);
      },
    },
    "S4 off: a read that started before a save event is applied": {
      decide: (state, event) => (event.type === "readOk" && state.read?.readSeq === event.readSeq
        ? decideGroupClock({ ...state, read: { ...state.read, saveEpoch: state.saveEpoch } }, event) : decideGroupClock(state, event)),
    },
    // #12307: a failed read that started before a save event
    // answered the selection, so no read resolved the member clock after it.
    "a failed read that started before a save event answers the selection": {
      decide: (state, event) => (event.type === "readFail" && state.read?.readSeq === event.readSeq
        ? decideGroupClock({ ...state, read: { ...state.read, saveEpoch: state.saveEpoch } }, event) : decideGroupClock(state, event)),
    },
    "Main: one read per account and organization, the worker clock kept across campaigns": {
      decide: (state, event) => (event.type === "select" && state.scopeKey === event.scopeKey && state.scopeKey
        ? { ...state, chapterId: event.chapterId } : decideGroupClock(state, event)),
      view: (state) => viewGroupClock({ ...state, chapterId: state.memberClock?.chapterId ?? state.chapterId }),
    },
    "#12286 v1: the table dropped while a campaign read is pending": {
      view: (state) => (state.answered ? viewGroupClock(state) : { ...viewGroupClock(state), zones: { released: false } }),
    },
    "#12286 v2: a failed read clears the table": {
      decide: (state, event) => {
        const next = decideGroupClock(state, event);
        return event.type === "readFail" && next !== state ? { ...next, table: null, memberClock: null } : next;
      },
    },
    "#12286 v3: a campaign switch discards pending saves": {
      decide: (state, event) => {
        const next = decideGroupClock(state, event);
        return event.type === "select" && next.scopeKey === state.scopeKey ? { ...next, queue: [], sending: null } : next;
      },
    },
    "ledger 1036 a: no sign-in generation in the scope": {
      scopeKeyOf: ({ userId, organizationId }) => groupClockScopeKey({ userId, organizationId }),
    },
    "ledger 1036 b: the worker clock survives a save that touched its campaign": {
      decide: (state, event) => {
        const next = decideGroupClock(state, event);
        return event.type === "saveOk" && next !== state ? { ...next, memberClock: state.memberClock } : next;
      },
    },
  };

  it.each(Object.entries(MUTATIONS))("catches: %s", (_label, mutation) => {
    expect(firstViolation(mutation)).not.toBeNull();
  }, 600_000);
});

import { describe, expect, it } from "vitest";
import { EMPTY_GROUP_CLOCK, decideGroupClock, groupClockScopeKey, viewGroupClock } from "../src/lib/groupClockDecision.js";
import { normalizeGroupTimeZones, zoneForGroup } from "../src/lib/groupTimeZoneModel.js";

// #9530, the design note's rows as short named traces on the pure decision
// #12307: the orderings the exhaustive walk is too short to
// reach whole, unit saves, account and organization switches on their own,
// row 12 kept positively, and readFailed on every named failure.

const ZONES = { la: "America/Los_Angeles", chi: "America/Chicago", den: "America/Denver" };
const MEMBER = { la: "Pacific/Honolulu", chi: "Pacific/Kiritimati", den: "Asia/Tokyo" };

function table({ chi = ZONES.chi, member = null, memberZone = null } = {}) {
  return normalizeGroupTimeZones({
    released: true,
    organization: { timeZone: "America/New_York", confirmed: true, canChange: true },
    chapters: Object.entries({ ...ZONES, chi }).map(([chapterId, timeZone]) => ({ chapterId, timeZone })),
    units: [
      { unitId: "unit-chi", chapterId: "chi", timeZone: "America/Denver" },
      { unitId: "unit-la", chapterId: "la", timeZone: "America/Phoenix" },
    ],
    ...(member ? { memberClock: { chapterId: member, timeZone: memberZone ?? MEMBER[member] } } : {}),
  });
}

// A tiny driver: each step is an event; reads the model asks for are started
// at once and remembered in order, so a trace can answer any of them.
function trace(identity = { sessionKey: 1, userId: "member", organizationId: "org" }) {
  let state = EMPTY_GROUP_CLOCK;
  const reads = [];
  let writeSeq = 0;
  const startReads = () => {
    for (const readSeq of state.outbox) { state = decideGroupClock(state, { type: "readStarted", readSeq }); reads.push(readSeq); }
    for (const writeSeq of state.sendOutbox) state = decideGroupClock(state, { type: "saveSent", writeSeq });
  };
  const api = {
    select(chapterId, change = {}) {
      Object.assign(identity, change);
      state = decideGroupClock(state, { type: "select", scopeKey: groupClockScopeKey(identity), chapterId, active: true });
      startReads();
      return api;
    },
    ok(index, zones) { state = decideGroupClock(state, { type: "readOk", readSeq: reads[index], zones }); startReads(); return api; },
    fail(index) { state = decideGroupClock(state, { type: "readFail", readSeq: reads[index] }); startReads(); return api; },
    setup() { state = decideGroupClock(state, { type: "setup" }); startReads(); return api; },
    retry() { state = decideGroupClock(state, { type: "retry" }); startReads(); return api; },
    save(touched) { state = decideGroupClock(state, { type: "saveStart", touched }); writeSeq = state.nextWriteSeq - 1; startReads(); return writeSeq; },
    saveOk(seq, zones) { state = decideGroupClock(state, { type: "saveOk", writeSeq: seq, zones }); startReads(); return api; },
    saveFail(seq) { state = decideGroupClock(state, { type: "saveFail", writeSeq: seq }); startReads(); return api; },
    get view() { return viewGroupClock(state); },
    get state() { return state; },
    get reads() { return reads; },
    viewer(chapterId) {
      const zones = viewGroupClock(state).zones;
      return zones.memberClock?.chapterId === chapterId ? zones.memberClock.timeZone : zoneForGroup(zones, { chapterId });
    },
  };
  return api;
}

describe("group clock named traces", () => {
  it("row 3: a failed chapter read keeps the chapter clock and says the read failed", () => {
    const t = trace().select("la").ok(0, table({ member: "la" })).select("chi").fail(1);
    expect(t.view).toMatchObject({ ready: true, readFailed: true });
    expect(t.viewer("chi")).toBe(ZONES.chi);
  });

  it("rows 4 and 5: a return read fails with readFailed, or succeeds with its own member clock", () => {
    const failed = trace().select("la").ok(0, table({ member: "la" })).select("chi").select("la");
    expect(failed.view.ready).toBe(false);
    failed.fail(2);
    expect(failed.view).toMatchObject({ ready: true, readFailed: true });
    expect(failed.viewer("la")).toBe(MEMBER.la);
    const answered = trace().select("la").ok(0, table({ member: "la" })).select("chi").select("la")
      .ok(2, table({ member: "la", memberZone: "Pacific/Pago_Pago" }));
    expect(answered.viewer("la")).toBe("Pacific/Pago_Pago");
    expect(answered.view.readFailed).toBe(false);
  });

  it("row 7, save first, and row 8: an acknowledged save outlasts a CHI read that started before it", () => {
    const t = trace().select("la").ok(0, table({ member: "la" }));
    const seq = t.save({ chapterId: "chi", timeZone: "America/Phoenix" });
    t.select("chi").saveOk(seq, table({ chi: "America/Phoenix" }));
    // Row 8: the CHI read started before the acknowledgment answers ok; it is read again.
    t.ok(1, table({ member: "chi" }));
    expect(t.view.ready).toBe(false);
    expect(zoneForGroup(t.view.zones, { chapterId: "chi" })).toBe("America/Phoenix");
    t.fail(t.reads.length - 1);
    expect(t.view).toMatchObject({ ready: true, readFailed: true });
    expect(zoneForGroup(t.view.zones, { chapterId: "chi" })).toBe("America/Phoenix");
  });

  it("row 7, read first: a CHI read that saw the database before the commit does not outlast the acknowledged save", () => {
    const t = trace().select("la").ok(0, table({ member: "la" }));
    const seq = t.save({ chapterId: "chi", timeZone: "America/Phoenix" });
    t.select("chi").ok(1, table({ member: "chi" }));
    expect(t.view.ready).toBe(false); // S2: the save is unsettled
    t.saveOk(seq, table({ chi: "America/Phoenix" }));
    expect(t.view.ready).toBe(true);
    expect(zoneForGroup(t.view.zones, { chapterId: "chi" })).toBe("America/Phoenix");
    expect(t.view.zones.memberClock).toBeUndefined();
    expect(t.reads).toHaveLength(3); // the member clock the save could change is read again
    t.ok(2, table({ chi: "America/Phoenix", member: "chi" }));
    expect(t.viewer("chi")).toBe(MEMBER.chi);
  });

  it("row 9: a failed setup read after a save keeps the saved table and says it failed", () => {
    const t = trace().select("la").ok(0, table({ member: "la" }));
    const seq = t.save({ chapterId: "chi", timeZone: "America/Phoenix" });
    t.saveOk(seq, table({ chi: "America/Phoenix" })).setup().fail(1);
    expect(t.view).toMatchObject({ ready: true, readFailed: true });
    expect(zoneForGroup(t.view.zones, { chapterId: "chi" })).toBe("America/Phoenix");
  });

  it("S3: a failed save reply is settled only by a read that starts after it and succeeds", () => {
    const t = trace().select("la").ok(0, table({ member: "la" }));
    const seq = t.save({ chapterId: "chi", timeZone: "America/Phoenix" });
    expect(t.view.ready).toBe(false);
    t.saveFail(seq);
    expect(t.view.ready).toBe(false);
    expect(t.reads).toHaveLength(2);
    // The recovery read fails: still not ready, and the read failure shows.
    t.fail(1);
    expect(t.view).toMatchObject({ ready: false, readFailed: true });
    // Returning to the window reads again; its success settles the save.
    t.retry();
    expect(t.reads).toHaveLength(3);
    t.ok(2, table({ chi: "America/Phoenix", member: "la" }));
    expect(t.view).toMatchObject({ ready: true, readFailed: false });
    expect(zoneForGroup(t.view.zones, { chapterId: "chi" })).toBe("America/Phoenix");
  });

  it("row 11 for a unit: a save to a unit in the open chapter drops its member clock and reads it again", () => {
    const t = trace().select("chi").ok(0, table({ member: "chi" }));
    const seq = t.save({ unitId: "unit-chi" });
    t.saveOk(seq, table());
    expect(t.view.zones.memberClock).toBeUndefined();
    expect(t.reads).toHaveLength(2);
    expect(t.view.ready).toBe(true);
  });

  it("row 12, positively: a save to another chapter's unit or zone keeps the worker clock on show", () => {
    const t = trace().select("la").ok(0, table({ member: "la" }));
    const unitSave = t.save({ unitId: "unit-chi" });
    t.saveOk(unitSave, table());
    expect(t.viewer("la")).toBe(MEMBER.la);
    const chapterSave = t.save({ chapterId: "chi", timeZone: "America/Phoenix" });
    t.saveOk(chapterSave, table({ chi: "America/Phoenix" }));
    expect(t.viewer("la")).toBe(MEMBER.la);
    expect(t.reads).toHaveLength(1);
  });

  it.each([["account", { userId: "someone-else" }], ["organization", { organizationId: "other-org" }]])(
    "rows 13 to 15: another %s starts held and unready, ignores the old answers, and fails held",
    (_what, change) => {
      const t = trace().select("la").ok(0, table({ member: "la" })).setup();
      const seq = t.save({ chapterId: "chi" });
      t.select("la", change);
      expect(t.view).toMatchObject({ ready: false, zones: { released: false } });
      t.ok(1, table({ member: "la" })).saveOk(seq, table({ chi: "America/Phoenix" }));
      expect(t.view).toMatchObject({ ready: false, zones: { released: false } });
      t.fail(t.reads.length - 1);
      expect(t.view).toMatchObject({ ready: true, readFailed: true, zones: { released: false } });
    },
  );

  it("row 17: LA → CHI → DEN (fails) → LA → CHI with late answers keeps the chapter and unit clocks and the worker clock only for its own campaign", () => {
    const t = trace().select("la").ok(0, table({ member: "la" }));
    t.select("chi");
    expect(t.view.ready).toBe(false);
    expect(t.viewer("chi")).toBe(ZONES.chi);
    expect(zoneForGroup(t.view.zones, { unitId: "unit-chi" })).toBe("America/Denver");
    t.select("den").fail(2);
    expect(t.view).toMatchObject({ ready: true, readFailed: true });
    expect(t.viewer("den")).toBe(ZONES.den);
    t.select("la");
    expect(t.viewer("la")).toBe(MEMBER.la);
    t.select("chi");
    const pending = t.view;
    t.ok(1, table({ member: "chi", memberZone: "Etc/GMT-12" })).fail(3);
    expect(t.view).toEqual(pending);
    t.ok(4, table({ member: "chi" }));
    expect(t.view).toMatchObject({ ready: true, readFailed: false });
    expect(t.viewer("chi")).toBe(MEMBER.chi);
    expect(zoneForGroup(t.view.zones, { unitId: "unit-chi" })).toBe("America/Denver");
  });

  it("row 19: a first read that fails is held, ready, and says it failed", () => {
    const t = trace().select("la").fail(0);
    expect(t.view).toMatchObject({ ready: true, readFailed: true, zones: { released: false } });
  });

  it("S1: a second save waits until the first is settled, including a failure's reconciliation", () => {
    const t = trace().select("chi").ok(0, table({ member: "chi" }));
    const first = t.save({ chapterId: "la" });
    const second = t.save({ chapterId: "chi" });
    expect(t.state.sending).toBe(first);
    t.saveFail(first);
    expect(t.state.sending).toBeNull(); // the second waits for the failure to be reconciled
    t.ok(t.reads.length - 1, table({ member: "chi" }));
    expect(t.state.sending).toBe(second);
    expect(t.view.ready).toBe(false);
    t.saveOk(second, table({ chi: "America/Phoenix" }));
    t.ok(t.reads.length - 1, table({ chi: "America/Phoenix", member: "chi" }));
    expect(t.view.ready).toBe(true);
    expect(zoneForGroup(t.view.zones, { chapterId: "chi" })).toBe("America/Phoenix");
  });

  // #12307: the CHI read that started before the acknowledgment
  // fails. It no longer answers the selection; a new read resolves the member
  // clock (the meeting time was already right from the acknowledged table).
  it("a failed read that started before an acknowledgment is read again and resolves the worker clock", () => {
    const t = trace().select("la").ok(0, table({ member: "la" }));
    const seq = t.save({ chapterId: "chi", timeZone: "America/Phoenix" });
    t.select("chi").saveOk(seq, table({ chi: "America/Phoenix" }));
    const asked = t.reads.length;
    t.fail(1);
    expect(t.reads).toHaveLength(asked + 1);
    expect(t.view.ready).toBe(false);
    t.ok(t.reads.length - 1, table({ chi: "America/Phoenix", member: "chi" }));
    expect(t.view).toMatchObject({ ready: true, readFailed: false });
    expect(t.viewer("chi")).toBe(MEMBER.chi);
  });
});

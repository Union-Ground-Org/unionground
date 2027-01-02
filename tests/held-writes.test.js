// PR #14591 review: a write started on a case tools tab belongs to what it
// changes, so it is still pending, and its outcome still told, after the tab
// that started it was closed and reopened (src/lib/heldWrites.js).
import { afterEach, describe, expect, it, vi } from "vitest";
import { beginHeldWrite, confirmHeld, heldEpoch, heldFailure, heldUnknown, heldWrite, showedHeldFailure, watchHeldWrite } from "../src/lib/heldWrites.js";
import { endFormDraftSession } from "../src/lib/formDraftSessions.js";

afterEach(() => { vi.useRealTimers(); });

describe("held writes", () => {
  it("holds one write per id and tells the mounts on screen when it starts and answers", () => {
    const api = {};
    const seen = [];
    const stop = watchHeldWrite(api, "identity:case-1", (event) => seen.push(event));
    const settle = beginHeldWrite(api, "identity:case-1", { private: true });
    expect(heldWrite(api, "identity:case-1")).toMatchObject({ base: { private: true } });
    expect(beginHeldWrite(api, "identity:case-1", { private: false })).toBeNull();
    // Another case and another api are other writes.
    expect(heldWrite(api, "identity:case-2")).toBeNull();
    expect(heldWrite({}, "identity:case-1")).toBeNull();

    settle({ value: { private: false }, failure: null });
    expect(heldWrite(api, "identity:case-1")).toBeNull();
    expect(seen).toEqual([
      { started: true, base: { private: true } },
      { settled: true, value: { private: false }, failure: null },
    ]);
    // It was saved, so nothing waits for a later mount; a second settle changes nothing.
    settle({ failure: "save" });
    expect(seen).toHaveLength(2);
    stop();
    expect(heldFailure(api, "identity:case-1", {})).toBeNull();
  });

  it("keeps a failure that answered with nothing on screen until a later mount has shown it", () => {
    const api = {};
    beginHeldWrite(api, "advance:case-1")({ failure: "caseStep.refusedChecklist" });
    const first = {};
    expect(heldFailure(api, "advance:case-2", first)).toBeNull();
    expect(heldFailure(api, "advance:case-1", first)).toBe("caseStep.refusedChecklist");
    // Round 4 review: asking takes nothing. A mount that asked and was left
    // before its notice rendered leaves the failure for the next mount.
    expect(heldFailure(api, "advance:case-1", first)).toBe("caseStep.refusedChecklist");
    const next = {};
    expect(heldFailure(api, "advance:case-1", next)).toBe("caseStep.refusedChecklist");
    // Showing another id's notice takes nothing from this one.
    showedHeldFailure(api, "advance:case-2", next);
    expect(heldFailure(api, "advance:case-1", {})).toBe("caseStep.refusedChecklist");

    // Once its notice is on screen the registry gives it up: no later mount
    // finds it, and the mount that showed it still has it (an effect React
    // runs twice), however often it says so.
    showedHeldFailure(api, "advance:case-1", next);
    showedHeldFailure(api, "advance:case-1", next);
    expect(heldFailure(api, "advance:case-1", next)).toBe("caseStep.refusedChecklist");
    expect(heldFailure(api, "advance:case-1", {})).toBeNull();
    expect(heldFailure(api, "advance:case-1", first)).toBeNull();
    // The mount lets go of it when it turns to another case.
    expect(heldFailure(api, "advance:case-2", next)).toBeNull();
    expect(heldFailure(api, "advance:case-1", next)).toBeNull();

    // And when a write starts: what the mount shows from then on is that write's.
    beginHeldWrite(api, "advance:case-3")({ failure: "procedure.advanceFailed" });
    const second = {};
    expect(heldFailure(api, "advance:case-3", second)).toBe("procedure.advanceFailed");
    showedHeldFailure(api, "advance:case-3", second);
    beginHeldWrite(api, "advance:case-3")({});
    expect(heldFailure(api, "advance:case-3", second)).toBeNull();
  });

  // PR #14591 round 5: a mount on screen was told the failure and that was
  // the end of it, though a reopened control that is still loading has
  // nothing to say it with. Left again then, nobody had been shown it.
  it("keeps a failure a mount on screen was told until a mount has shown it", () => {
    const api = {};
    const seen = [];
    const stop = watchHeldWrite(api, "advance:case-1", (event) => seen.push(event));
    beginHeldWrite(api, "advance:case-1")({ failure: "caseStep.refusedChecklist" });
    expect(seen).toEqual([{ started: true, base: null }, { settled: true, failure: "caseStep.refusedChecklist" }]);
    // Told is not said: the mount is left before its notice rendered.
    stop();
    const next = {};
    expect(heldFailure(api, "advance:case-1", next)).toBe("caseStep.refusedChecklist");
    showedHeldFailure(api, "advance:case-1", next);
    expect(heldFailure(api, "advance:case-1", {})).toBeNull();
    // React runs a new mount's effect twice: the mount that showed it still has it.
    expect(heldFailure(api, "advance:case-1", next)).toBe("caseStep.refusedChecklist");

    // A mount that stays on screen and shows it takes it out for every later one.
    const stayed = {};
    const leave = watchHeldWrite(api, "advance:case-2", () => {});
    beginHeldWrite(api, "advance:case-2")({ failure: "procedure.advanceFailed" });
    expect(heldFailure(api, "advance:case-2", {})).toBe("procedure.advanceFailed");
    showedHeldFailure(api, "advance:case-2", stayed);
    leave();
    expect(heldFailure(api, "advance:case-2", {})).toBeNull();
    expect(heldFailure(api, "advance:case-2", stayed)).toBe("procedure.advanceFailed");

    // A failure its caller does not keep is only told, mount or no mount.
    const told = [];
    watchHeldWrite(api, "identity:case-3", (event) => told.push(event));
    beginHeldWrite(api, "identity:case-3", 0)({ value: 1, failure: "reload" }, false);
    expect(told.at(-1)).toEqual({ settled: true, value: 1, failure: "reload" });
    expect(heldFailure(api, "identity:case-3", {})).toBeNull();
    // And the next write drops one that was kept and never shown.
    beginHeldWrite(api, "identity:case-3", 1)({ failure: "save" });
    expect(heldFailure(api, "identity:case-3", {})).toBe("save");
    const settle = beginHeldWrite(api, "identity:case-3", 1);
    expect(heldFailure(api, "identity:case-3", {})).toBeNull();
    settle({ value: 2 });
  });

  it("keeps nothing for a success, for a failure the caller does not keep, or past the next write", () => {
    const api = {};
    beginHeldWrite(api, "a")({ value: 1 });
    expect(heldFailure(api, "a", {})).toBeNull();
    beginHeldWrite(api, "a")({ value: 1, failure: "reload" }, false);
    expect(heldFailure(api, "a", {})).toBeNull();
    beginHeldWrite(api, "a")({ failure: "save" });
    const settle = beginHeldWrite(api, "a");
    expect(heldFailure(api, "a", {})).toBeNull();
    settle();
  });

  // Round 2 review: a write that has not answered may still commit, so its
  // hold never ends on a clock. A second write let through beside it could be
  // answered first and leave the control showing the wrong one.
  it("holds a write for as long as it is unanswered, on no timer", () => {
    vi.useFakeTimers();
    const api = {};
    const seen = [];
    watchHeldWrite(api, "a", (event) => seen.push(event));
    const settle = beginHeldWrite(api, "a", "before");
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(30_000);
    expect(heldWrite(api, "a")).toMatchObject({ base: "before" });
    vi.advanceTimersByTime(3_600_000);
    expect(heldWrite(api, "a")).toMatchObject({ base: "before" });
    expect(beginHeldWrite(api, "a", "second")).toBeNull();
    expect(seen).toEqual([{ started: true, base: "before" }]);

    settle({ value: "after" });
    expect(seen.at(-1)).toEqual({ settled: true, value: "after" });
    expect(heldWrite(api, "a")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    const next = beginHeldWrite(api, "a", "after");
    expect(next).toBeTypeOf("function");
    next();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps only the newest fifty failures that nothing on screen was told", () => {
    const api = {};
    for (let index = 0; index < 60; index += 1) beginHeldWrite(api, `case-${index}`)({ failure: `refused-${index}` });
    for (let index = 0; index < 10; index += 1) expect(heldFailure(api, `case-${index}`, {})).toBeNull();
    expect(heldFailure(api, "case-10", {})).toBe("refused-10");
    expect(heldFailure(api, "case-59", {})).toBe("refused-59");

    // A failure kept again counts as new, so an older one goes before it.
    const other = {};
    for (let index = 0; index < 50; index += 1) beginHeldWrite(other, `case-${index}`)({ failure: "first" });
    beginHeldWrite(other, "case-0")({ failure: "again" });
    beginHeldWrite(other, "case-50")({ failure: "first" });
    expect(heldFailure(other, "case-1", {})).toBeNull();
    expect(heldFailure(other, "case-0", {})).toBe("again");
    expect(heldFailure(other, "case-50", {})).toBe("first");
  });

  it("starts a new sign-in with no write held and no failure kept, and drops the earlier sign-in's", () => {
    const api = {};
    const earlier = [];
    watchHeldWrite(api, "a", (event) => earlier.push(event));
    const settle = beginHeldWrite(api, "a", 1);
    beginHeldWrite(api, "b")({ failure: "save" });
    endFormDraftSession();
    expect(heldWrite(api, "a")).toBeNull();
    expect(heldFailure(api, "b", {})).toBeNull();
    const seen = [];
    watchHeldWrite(api, "a", (event) => seen.push(event));
    // The earlier sign-in's write answers into nothing: neither sign-in's
    // mounts are told, and no failure waits for anyone.
    settle({ value: 2, failure: "save" });
    expect(seen).toEqual([]);
    expect(earlier).toEqual([{ started: true, base: 1 }]);
    expect(heldFailure(api, "a", {})).toBeNull();
    const next = beginHeldWrite(api, "a", 2);
    expect(next).toBeTypeOf("function");
    expect(seen).toEqual([{ started: true, base: 2 }]);
    next();
  });

  it("drops an answer that arrives after the sign-in ended, before anything else asked", () => {
    const api = {};
    const earlier = [];
    watchHeldWrite(api, "a", (event) => earlier.push(event));
    const settle = beginHeldWrite(api, "a", 1);
    endFormDraftSession();
    settle({ failure: "save" });
    expect(earlier).toEqual([{ started: true, base: 1 }]);
    expect(heldFailure(api, "a", {})).toBeNull();
    expect(heldWrite(api, "a")).toBeNull();
  });

  // Round 3 review: a write that failed with nothing read afterwards may have
  // committed. Its id stays unknown, with no second write, until it is read.
  it("keeps an outcome nothing could read as unknown, starts no write for it, and tells every mount when it is read", () => {
    const api = {};
    const seen = [];
    const stop = watchHeldWrite(api, "identity:case-1", (event) => seen.push(event));
    expect(heldUnknown(api, "identity:case-1")).toBeNull();
    beginHeldWrite(api, "identity:case-1", { private: true })({ failure: "unconfirmed", unknown: true });
    expect(seen.at(-1)).toEqual({ settled: true, failure: "unconfirmed", unknown: true });
    expect(heldUnknown(api, "identity:case-1")).toEqual({ base: { private: true } });
    // The mount on screen was told and left before it had said the failure
    // (while the outcome is unknown its notice says only that): the failure
    // waits, and so does the unknown outcome, with no mount on screen at all.
    stop();
    expect(heldFailure(api, "identity:case-1", {})).toBe("unconfirmed");
    expect(heldUnknown(api, "identity:case-1")).toEqual({ base: { private: true } });
    expect(beginHeldWrite(api, "identity:case-1", { private: true })).toBeNull();
    // Another case and another api are other outcomes.
    expect(heldUnknown(api, "identity:case-2")).toBeNull();
    expect(heldUnknown({}, "identity:case-1")).toBeNull();

    const first = [];
    const second = [];
    watchHeldWrite(api, "identity:case-1", (event) => first.push(event));
    watchHeldWrite(api, "identity:case-1", (event) => second.push(event));
    confirmHeld(api, "identity:case-1", { private: false });
    expect(first).toEqual([{ confirmed: true, value: { private: false } }]);
    expect(second).toEqual(first);
    expect(heldUnknown(api, "identity:case-1")).toBeNull();
    // Round 4 review: a read of a setting with nothing unknown is told too,
    // so every mount shows the one accepted read.
    confirmHeld(api, "identity:case-1", { private: true });
    expect(first).toEqual([{ confirmed: true, value: { private: false } }, { confirmed: true, value: { private: true } }]);
    expect(second).toEqual(first);
    const next = beginHeldWrite(api, "identity:case-1", { private: false });
    expect(next).toBeTypeOf("function");
    next();
  });

  // Round 4 review: two mounts of one setting each had a read out, and the
  // older answer replaced the newer. The id has one epoch for every mount.
  it("moves the id's epoch when a write starts or answers and when a read is accepted, and at no other time", () => {
    const api = {};
    const stop = watchHeldWrite(api, "identity:case-1", () => {});
    const other = watchHeldWrite(api, "identity:case-1", () => {});
    const start = heldEpoch(api, "identity:case-1");
    expect(heldEpoch(api, "identity:case-1")).toBe(start);
    heldFailure(api, "identity:case-1", {});
    heldUnknown(api, "identity:case-1");
    expect(heldEpoch(api, "identity:case-1")).toBe(start);

    const seen = [start];
    const moved = () => { const now = heldEpoch(api, "identity:case-1"); expect(seen).not.toContain(now); seen.push(now); };
    const settle = beginHeldWrite(api, "identity:case-1", { private: true });
    moved();
    settle({ failure: "unconfirmed", unknown: true });
    moved();
    // A second settle of the same write is nothing new.
    settle({ value: { private: false } });
    expect(heldEpoch(api, "identity:case-1")).toBe(seen.at(-1));
    confirmHeld(api, "identity:case-1", { private: false });
    moved();
    confirmHeld(api, "identity:case-1", { private: false });
    moved();
    // Another case, and another api, have their own.
    expect(heldEpoch(api, "identity:case-2")).toBe(0);
    expect(heldEpoch({}, "identity:case-1")).toBe(0);
    watchHeldWrite(api, "identity:case-2", () => {});
    beginHeldWrite(api, "identity:case-2")();
    expect(heldEpoch(api, "identity:case-1")).toBe(seen.at(-1));

    // A mount is told the epoch has moved before it hears why, so the read
    // it starts on hearing is under the new one.
    const heard = [];
    watchHeldWrite(api, "identity:case-1", () => heard.push(heldEpoch(api, "identity:case-1")));
    confirmHeld(api, "identity:case-1", { private: true });
    moved();
    expect(heard).toEqual([seen.at(-1)]);

    // The epoch is kept only while a mount is on screen, and a new sign-in
    // starts again.
    stop();
    expect(heldEpoch(api, "identity:case-1")).toBe(seen.at(-1));
    endFormDraftSession();
    expect(heldEpoch(api, "identity:case-1")).toBe(0);
    other();
  });

  it("keeps no epoch for an id with no mount on screen", () => {
    const api = {};
    for (let index = 0; index < 200; index += 1) {
      beginHeldWrite(api, `case-${index}`)({ value: index });
      confirmHeld(api, `case-${index}`, index);
      expect(heldEpoch(api, `case-${index}`)).toBe(0);
    }
    const stop = watchHeldWrite(api, "case-0", () => {});
    confirmHeld(api, "case-0", 1);
    expect(heldEpoch(api, "case-0")).not.toBe(0);
    stop();
    expect(heldEpoch(api, "case-0")).toBe(0);
  });

  it("keeps the failure beside an unknown outcome that answered with nothing on screen", () => {
    const api = {};
    beginHeldWrite(api, "a", 1)({ failure: "unconfirmed", unknown: true });
    expect(heldFailure(api, "a", {})).toBe("unconfirmed");
    // Saying the failure reads nothing: the outcome is still unknown.
    expect(heldUnknown(api, "a")).toEqual({ base: 1 });
    expect(beginHeldWrite(api, "a", 1)).toBeNull();
  });

  it("keeps only the newest fifty unknown outcomes, and none past their sign-in", () => {
    const api = {};
    for (let index = 0; index < 60; index += 1) beginHeldWrite(api, `case-${index}`, index)({ failure: "unconfirmed", unknown: true });
    expect(heldUnknown(api, "case-9")).toBeNull();
    expect(heldUnknown(api, "case-10")).toEqual({ base: 10 });
    expect(heldUnknown(api, "case-59")).toEqual({ base: 59 });

    const settle = beginHeldWrite(api, "case-9", 9);
    expect(settle).toBeTypeOf("function");
    endFormDraftSession();
    expect(heldUnknown(api, "case-59")).toBeNull();
    // The earlier sign-in's write answers into nothing.
    settle({ failure: "unconfirmed", unknown: true });
    expect(heldUnknown(api, "case-9")).toBeNull();
    expect(heldFailure(api, "case-9", {})).toBeNull();
    const next = beginHeldWrite(api, "case-59", 59);
    expect(next).toBeTypeOf("function");
    next();
  });
});

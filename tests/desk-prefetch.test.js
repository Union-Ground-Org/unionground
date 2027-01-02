// PERF-UG-DEMO-ROLE-SWITCH-STAFF-DESK-READS-START-LATE-20261124 (#9840):
// a desk read started before the desk mounts belongs to the visit that started
// it, is used once, only under its own key and only while fresh; a started
// read that failed is replaced by the desk's own read (#9840).
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  advisorOverviewOnly, coordinatorKpisOnly, createDeskPrefetch, DESK_PREFETCH_MAX_AGE_MS,
  useDeskPrefetchStore, useDeskPrefetchVisit, workspaceSectionAt,
} from "../src/lib/deskPrefetch.js";
import { ownsLoadDeadline, SHELL_LOAD_DEADLINE_MS } from "../src/lib/loadDeadline.js";
import { useDesk } from "../src/lib/useDesk.js";

const own = (value) => vi.fn(async () => value);

describe("desk prefetch", () => {
  it("hands a started read to the first take for the same key only, and reads for itself after", async () => {
    const prefetch = createDeskPrefetch();
    const started = vi.fn(async () => "started");
    expect(prefetch.start("coordinator:full:u:o:c:en", started)).toBe(true);
    expect(prefetch.start("coordinator:full:u:o:c:en", started)).toBe(false);
    expect(started).toHaveBeenCalledTimes(1);
    const otherScope = own("own-other");
    await expect(prefetch.take("coordinator:full:u:o:c-other:en", otherScope)).resolves.toBe("own-other");
    const first = own("own");
    await expect(prefetch.take("coordinator:full:u:o:c:en", first)).resolves.toBe("started");
    expect(first).not.toHaveBeenCalled();
    const second = own("own-again");
    await expect(prefetch.take("coordinator:full:u:o:c:en", second)).resolves.toBe("own-again");
  });

  it("drops a stale read: the desk reads for itself", async () => {
    let clock = 1_000;
    const prefetch = createDeskPrefetch({ now: () => clock });
    prefetch.start("advisor:overview:u:o:c", async () => "started");
    clock += DESK_PREFETCH_MAX_AGE_MS;
    const read = own("own");
    await expect(prefetch.take("advisor:overview:u:o:c", read)).resolves.toBe("own");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("replaces a started read that failed with one read of the desk's own, whose result or failure is the desk's", async () => {
    const prefetch = createDeskPrefetch();
    prefetch.start("advisor:full:u:o:c", async () => { throw new Error("transient"); });
    const read = own("own");
    await expect(prefetch.take("advisor:full:u:o:c", read)).resolves.toBe("own");
    expect(read).toHaveBeenCalledTimes(1);
    prefetch.start("advisor:full:u:o:c", () => { throw new Error("sync"); });
    const refused = vi.fn(async () => { throw new Error("refused"); });
    await expect(prefetch.take("advisor:full:u:o:c", refused)).rejects.toThrow("refused");
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("leaves an untaken failure silent", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const prefetch = createDeskPrefetch();
      prefetch.start("coordinator:full:u:o:c:en", async () => { throw new Error("never taken"); });
      prefetch.clear();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("decides each desk's reader from the page, as the desks do", () => {
    expect(workspaceSectionAt("/m/coordinator", "")).toBe("overview");
    expect(workspaceSectionAt("/m/advisor", "")).toBe("overview");
    expect(coordinatorKpisOnly("coordinator-funnel", "")).toBe(true);
    expect(coordinatorKpisOnly("coordinator-funnel", "?case=c-1")).toBe(false);
    expect(coordinatorKpisOnly("overview", "")).toBe(false);
    expect(advisorOverviewOnly("overview")).toBe(true);
    expect(advisorOverviewOnly("advisor-turnout")).toBe(true);
    expect(advisorOverviewOnly("advisor-workload")).toBe(false);
  });
});

describe("a started read belongs to one visit (#9840)", () => {
  const visit = { view: "coordinator", location: "/m/coordinator", hat: "coordinator", authorized: true, userId: "u", scope: "u:o:c" };
  function mounted() {
    return renderHook((props) => {
      const ref = useDeskPrefetchStore();
      useDeskPrefetchVisit(ref, props);
      return ref;
    }, { initialProps: visit });
  }
  const startedThenTaken = async (ref) => {
    ref.current.start("coordinator:full:u:o:c:en", async () => "started");
    return ref.current.take("coordinator:full:u:o:c:en", async () => "fresh");
  };

  it("keeps the read while the visit stays the same", async () => {
    const { result, rerender } = mounted();
    result.current.current.start("coordinator:full:u:o:c:en", async () => "started");
    rerender({ ...visit });
    await expect(result.current.current.take("coordinator:full:u:o:c:en", async () => "fresh")).resolves.toBe("started");
  });

  it.each([
    ["leaving the page and coming back (a new switch)", { view: "today" }],
    //  on #9840: a read started for one page of the desk is not taken on another.
    ["moving to another page of the same desk", { location: "/m/coordinator#coordinator-cases" }],
    ["opening a case on the same desk page", { location: "/m/coordinator?case=c-1" }],
    ["changing the worn hat", { hat: "member" }],
    ["the hat no longer being authorized", { authorized: false }],
    ["signing out", { userId: null }],
    ["another account", { userId: "v" }],
    ["another organization or campaign", { scope: "u:o:c2" }],
  ])("empties the store on %s", async (_name, change) => {
    const { result, rerender } = mounted();
    result.current.current.start("coordinator:full:u:o:c:en", async () => "started");
    rerender({ ...visit, ...change });
    rerender({ ...visit });
    await expect(result.current.current.take("coordinator:full:u:o:c:en", async () => "fresh")).resolves.toBe("fresh");
  });

  it("does not prefetch the queue or KPIs for a dashboard-only visit", () => {
    const { result, rerender } = mounted();
    const read = own("started");
    const dashboards = "/m/coordinator/cases/dashboards";
    const caseKey = "coordinator:cases:u:o:c:en";
    const kpiKey = "coordinator:desk-kpis:u:o:c";
    rerender({ ...visit, location: dashboards + "?caseDeadline=due" });
    expect(result.current.current.start(caseKey, read)).toBe(false);
    expect(result.current.current.start(kpiKey, read)).toBe(false);
    expect(read).not.toHaveBeenCalled();

    rerender({ ...visit, location: dashboards + "?case=c-1" });
    expect(result.current.current.start(caseKey, read)).toBe(true);
    expect(result.current.current.start(kpiKey, read)).toBe(true);

    rerender({ ...visit, location: "/m/coordinator/cases/queue" });
    expect(result.current.current.start(caseKey, read)).toBe(true);
    expect(result.current.current.start(kpiKey, read)).toBe(true);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("empties the store when the shell unmounts", async () => {
    const { result, unmount } = mounted();
    const ref = result.current;
    ref.current.start("coordinator:full:u:o:c:en", async () => "started");
    unmount();
    await expect(ref.current.take("coordinator:full:u:o:c:en", async () => "fresh")).resolves.toBe("fresh");
    await expect(startedThenTaken(ref)).resolves.toBe("started");
  });
});

// BUG-UNIONGROUND-STAFF-DESK-READ-AFTER-FAILED-EARLY-READ-GETS-LEFTOVER-DEADLINE-20261125
// (#10080, seed walk row 40): the desk's one 10 s deadline started at the take,
// so a started read that failed late, or never landed, left the desk's own read
// only the rest of those 10 s, and "Load failed" showed until a retry read fresh.
describe("a desk that takes a read started before it mounted (#10080)", () => {
  afterEach(() => { vi.useRealTimers(); });
  const KEY = "coordinator:full:u:o:c:en";
  const after = (ms, value) => () => new Promise((resolve) => { setTimeout(() => resolve(value), ms); });
  const failsAfter = (ms) => () => new Promise((_, reject) => { setTimeout(() => reject(new Error("contended")), ms); });
  const deskTaking = (prefetch, read) => ({ loadDesk: () => prefetch.take(KEY, read, { deadlineMs: SHELL_LOAD_DEADLINE_MS }) });

  it("gives the desk's own read a full deadline when the started read fails late", async () => {
    vi.useFakeTimers();
    const prefetch = createDeskPrefetch();
    prefetch.start(KEY, failsAfter(9_000));
    const read = vi.fn(after(2_000, { cases: ["own"] }));
    const api = deskTaking(prefetch, read);
    const { result } = renderHook(() => useDesk(api));
    await act(() => vi.advanceTimersByTimeAsync(9_000));
    expect(read).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(result.current.error).toBe("");
    expect(result.current.desk).toEqual({ cases: ["own"] });
  });

  it("reads for itself, with a full deadline, when the started read has not landed by the deadline", async () => {
    vi.useFakeTimers();
    const prefetch = createDeskPrefetch();
    prefetch.start(KEY, after(60_000, { cases: ["started"] }));
    const read = vi.fn(after(3_000, { cases: ["own"] }));
    const api = deskTaking(prefetch, read);
    const { result } = renderHook(() => useDesk(api));
    await act(() => vi.advanceTimersByTimeAsync(SHELL_LOAD_DEADLINE_MS));
    expect(read).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBe("");
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(result.current.desk).toEqual({ cases: ["own"] });
  });

  it("still says Load failed when the desk's own read also runs past its deadline", async () => {
    vi.useFakeTimers();
    const prefetch = createDeskPrefetch();
    prefetch.start(KEY, failsAfter(1_000));
    const read = vi.fn(after(60_000, { cases: ["own"] }));
    const api = deskTaking(prefetch, read);
    const { result } = renderHook(() => useDesk(api));
    await act(() => vi.advanceTimersByTimeAsync(1_000 + SHELL_LOAD_DEADLINE_MS - 1));
    expect(result.current.error).toBe("");
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(result.current.error).toBe("Load failed");
    expect(result.current.desk).toBeNull();
  });

  it("keeps the one deadline for a desk read that takes nothing, and leaves a take without a deadline unmarked", async () => {
    vi.useFakeTimers();
    const api = { loadDesk: vi.fn(after(SHELL_LOAD_DEADLINE_MS + 1_000, { cases: ["late"] })) };
    const { result } = renderHook(() => useDesk(api));
    await act(() => vi.advanceTimersByTimeAsync(SHELL_LOAD_DEADLINE_MS));
    expect(result.current.error).toBe("Load failed");
    const prefetch = createDeskPrefetch();
    prefetch.start(KEY, async () => "started");
    const taken = prefetch.take(KEY, async () => "own");
    expect(ownsLoadDeadline(taken)).toBe(false);
    await expect(taken).resolves.toBe("started");
    expect(ownsLoadDeadline(prefetch.take(KEY, async () => "own", { deadlineMs: SHELL_LOAD_DEADLINE_MS }))).toBe(true);
  });
});

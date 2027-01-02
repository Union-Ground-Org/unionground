// PERF: the signed-in shell re-projected its whole route on every registry
// change, about 137 full projections on a cold staff route. src/App.jsx now
// sends every projectRoute through createRouteProjectionFlight: one pass at a
// time, and a request during it re-runs the pass once afterwards. These tests
// prove the speed change shows no stale data: the last committed projection
// always equals a fresh projection of the settled registry, and a change that
// lands while a pass runs is always projected by a later pass.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRouteProjectionFlight } from "../src/lib/routeProjectionFlight.js";

const passes = vi.hoisted(() => ({ count: 0 }));
vi.mock("../src/lib/memberApi.js", async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, loadMemberApp: async (...args) => { passes.count += 1; return original.loadMemberApp(...args); } };
});
const { createMemberSessionLoader } = await import("../src/lib/memberSessionLoader.js");

afterEach(() => vi.useRealTimers());

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createRouteProjectionFlight", () => {
  it("runs one pass at a time and re-runs once, with the newest arguments, after it settles", async () => {
    const flight = createRouteProjectionFlight();
    const started = [];
    const gates = [];
    const run = (label) => () => { started.push(label); const gate = deferred(); gates.push(gate); return gate.promise; };
    const key = () => ({ view: "steward" });
    const first = flight.request(run("a"), key);
    const queued = ["b", "c", "d"].map((label) => flight.request(run(label), key));
    expect(started).toEqual(["a"]);
    expect(queued[0]).toBe(queued[1]);
    expect(queued[1]).toBe(queued[2]);
    gates[0].resolve("pass a");
    await expect(first).resolves.toBe("pass a");
    await tick();
    expect(started).toEqual(["a", "d"]);
    gates[1].resolve("pass d");
    await expect(Promise.all(queued)).resolves.toEqual(["pass d", "pass d", "pass d"]);
    await tick();
    expect(started).toEqual(["a", "d"]);
  });

  it("drops a queued re-run whose key moved while it waited, as the effect gate would", async () => {
    const flight = createRouteProjectionFlight();
    let epoch = 0;
    const started = [];
    const gate = deferred();
    flight.request(() => { epoch += 1; started.push("pass"); return gate.promise; }, () => ({ epoch }));
    const queued = flight.request(() => { started.push("queued"); return Promise.resolve("ran"); }, () => ({ epoch }));
    epoch += 1; // a same-member new sign-in moves the epoch and requests nothing
    gate.resolve("pass");
    await expect(queued).resolves.toBeUndefined();
    await tick();
    expect(started).toEqual(["pass"]);
    await expect(flight.request(() => Promise.resolve("next"), () => ({ epoch }))).resolves.toBe("next");
  });

  it("answers a caller only after a pass that started after it asked", async () => {
    const flight = createRouteProjectionFlight();
    const order = [];
    const gate = deferred();
    flight.request(() => { order.push("running pass"); return gate.promise; }, () => ({}));
    const caller = flight.request(() => { order.push("trailing pass"); return Promise.resolve(); }, () => ({}))
      .then(() => order.push("caller settled"));
    await tick();
    expect(order).toEqual(["running pass"]);
    gate.resolve();
    await caller;
    expect(order).toEqual(["running pass", "trailing pass", "caller settled"]);
  });

  it("hands a failed pass to its callers and keeps serving later requests", async () => {
    const flight = createRouteProjectionFlight();
    const gate = deferred();
    const first = flight.request(() => gate.promise, () => ({}));
    const queued = flight.request(() => Promise.reject(new Error("Request timed out")), () => ({}));
    gate.reject(new Error("first failed"));
    await expect(first).rejects.toThrow("first failed");
    await expect(queued).rejects.toThrow("Request timed out");
    await expect(flight.request(() => { throw new Error("thrown"); }, () => ({}))).rejects.toThrow("thrown");
    await expect(flight.request(() => Promise.resolve("later"), () => ({}))).resolves.toBe("later");
  });

  it("starts at once for another key and answers the superseded pass's queued callers with the new pass", async () => {
    const flight = createRouteProjectionFlight();
    const started = [];
    const gate = deferred();
    flight.request(() => { started.push("home"); return gate.promise; }, () => ({ view: "home" }));
    const queuedHome = flight.request(() => { started.push("home again"); return Promise.resolve("home again"); }, () => ({ view: "home" }));
    const messages = flight.request(() => { started.push("messages"); return Promise.resolve("messages"); }, () => ({ view: "messages" }));
    expect(started).toEqual(["home", "messages"]);
    await expect(messages).resolves.toBe("messages");
    await expect(queuedHome).resolves.toBe("messages");
    gate.resolve("home");
    await tick();
    // The superseded pass settling later starts nothing.
    expect(started).toEqual(["home", "messages"]);
  });

  it("treats a moved projection epoch as another key, so a reset never waits on a pass that cannot commit", () => {
    const flight = createRouteProjectionFlight();
    let epoch = 0;
    const started = [];
    const run = (label) => () => { epoch += 1; started.push(label); return new Promise(() => {}); };
    const key = () => ({ view: "steward", epoch });
    flight.request(run("pass"), key);
    flight.request(run("joined"), key);
    expect(started).toEqual(["pass"]);
    epoch += 1; // a sign-in change or scope reset
    flight.request(run("after reset"), key);
    expect(started).toEqual(["pass", "after reset"]);
  });
});

// The App model: the effect projects on every registry notice (React batches
// notices inside one task into one render) and commits only the newest epoch,
// exactly as App.jsx's projectRouteOnce and commitMemberData do.
const USER = { id: "fictional-steward", email: "steward@example.test" };
const iso = (minutesAgo) => new Date(Date.UTC(2026, 11, 18, 15) - minutesAgo * 60000).toISOString();
const range = (n, make) => Array.from({ length: n }, (_, index) => make(index));

function chapterRows() {
  const conversations = range(5, (i) => ({ id: `c${i}`, user_id: USER.id, title: "Chapter steward", initials: "CS", updated_at: iso(i) }));
  const threads = range(12, (i) => ({ id: `t${i}`, space_id: `s${i % 3}`, title: `Thread ${i}`, updated_at: iso(i), created_at: iso(i + 1) }));
  return {
    "table:member_profiles": { id: USER.id, first_name: "Sam", full_name: "Sam Steward", initials: "SS", language: "en", chapter_id: "chapter-1" },
    "table:member_notifications": range(20, (i) => ({ id: `n${i}`, user_id: USER.id, kind: "messages", created_at: iso(i), read_at: i % 2 ? iso(i) : null })),
    "table:member_conversations": conversations,
    "table:member_conversation_summaries": conversations.map((c) => ({ conversation_id: c.id, unread_count: 1, latest_message: "hi" })),
    "table:member_messages": range(60, (i) => ({ id: `m${i}`, user_id: USER.id, conversation_id: `c${i % 5}`, body: `Message ${i}`, created_at: iso(i), sender: i % 2 ? "member" : "steward" })),
    "table:member_roles": [{ role: "steward" }],
    "rpc:get_staff_mfa_standing": { assured: true, blocked: false, holdsStaffRole: true, enrolled: true },
    "table:chapter_spaces": range(3, (i) => ({ id: `s${i}`, name: `Space ${i}`, updated_at: iso(i) })),
    "table:chapter_threads": threads,
    "table:chapter_thread_posts": range(40, (i) => ({ id: `p${i}`, thread_id: `t${i % 12}`, author_id: `a${i % 6}`, body: `Post ${i}`, created_at: iso(i) })),
    "table:chapter_task_messages": range(30, (i) => ({ id: `tm${i}`, task_id: `task${i % 15}`, author_id: `a${i % 6}`, body: `Task message ${i}`, created_at: iso(i) })),
    "rpc:list_member_message_reactions": range(30, (i) => ({ id: `r${i}`, source_kind: "private", private_message_id: `m${i}`, emoji: "+1", user_id: `a${i % 6}` })),
    "table:chapter_tasks": range(15, (i) => ({ id: `task${i}`, title: `Task ${i}`, status: ["backlog", "in_progress", "needs_review", "done"][i % 4], order_index: i, created_at: iso(i), updated_at: iso(i), assignee_id: `a${i % 6}` })),
    "rpc:list_chapter_task_assignees": range(6, (i) => ({ user_id: `a${i}`, full_name: `Person ${i}`, initials: "PP" })),
    "table:chapter_task_assignments": range(20, (i) => ({ id: `as${i}`, task_id: `task${i % 15}`, assignee_id: `a${i % 6}`, position: Math.floor(i / 15), assigned_at: iso(i) })),
    "table:member_cases": range(6, (i) => ({ id: `case${i}`, user_id: USER.id, status: i % 3 ? "active" : "resolved", case_type: "discipline", updated_at: iso(i), title: `Case ${i}` })),
    "table:member_events": range(4, (i) => ({ id: `e${i}`, title: `Event ${i}`, starts_at: iso(-i * 60), chapter_id: "chapter-1" })),
  };
}

// Each read answers after a latency fixed by its resource name and call
// number, so every run of a test sees the same interleaving.
function stubClient(rows, { held = null, latencyMs = null } = {}) {
  let calls = 0;
  const respond = (resource) => {
    calls += 1;
    const value = Object.hasOwn(rows, resource) ? rows[resource] : resource.startsWith("rpc:") ? null : [];
    const answer = { data: structuredClone(value), error: null };
    if (held?.resource === resource) {
      held.resource = null;
      return new Promise((resolve) => { held.release = () => resolve(answer); });
    }
    const ms = latencyMs?.(resource) ?? 5 + ((resource.length * 7 + calls * 13) % 40);
    return new Promise((resolve) => setTimeout(() => resolve(answer), ms));
  };
  const chain = (resource) => {
    let proxy;
    proxy = new Proxy(function query() {}, {
      get(_target, property) {
        if (property === "then") { const pending = respond(resource); return pending.then.bind(pending); }
        return () => proxy;
      },
    });
    return proxy;
  };
  return {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: (table) => chain(`table:${table}`),
    rpc: (name) => respond(`rpc:${name}`),
  };
}

const plain = (value) => JSON.stringify(value ?? null, (_key, item) => (typeof item === "function" ? undefined : item));

function mountShell(loader, view, { coalesced, afterRead = null }) {
  const flight = createRouteProjectionFlight();
  const state = { epoch: 0, commits: [], pending: new Set(), shown: [] };
  let projectRoute;
  const projectRouteOnce = async () => {
    const epoch = ++state.epoch;
    const data = await loader.loadRoute(view);
    await afterRead?.({ loader, projectRoute });
    if (data && epoch === state.epoch) state.commits.push({ data, revision: loader.revision });
  };
  projectRoute = () => {
    // As App.jsx does: a request restarts the projection clock even when it
    // joins the running pass.
    if (coalesced) loader.noteProjectionRequest();
    const promise = coalesced
      ? flight.request(projectRouteOnce, () => ({ loader, invalidations: loader.invalidations, view, epoch: state.epoch }))
      : projectRouteOnce();
    const tracked = promise.catch(() => {}).finally(() => state.pending.delete(tracked));
    state.pending.add(tracked);
    return promise;
  };
  let renderQueued = false;
  const unsubscribe = loader.subscribe(() => {
    if (renderQueued) return;
    renderQueued = true;
    setTimeout(() => {
      renderQueued = false;
      state.shown.push(loader.stateForRoute(view));
      projectRoute();
    }, 0);
  });
  projectRoute();
  return { state, projectRoute, unsubscribe };
}

async function settle(state) {
  for (let round = 0; round < 500; round += 1) {
    await vi.advanceTimersByTimeAsync(50);
    if (!state.pending.size && !vi.getTimerCount()) return;
  }
  throw new Error("the route never settled");
}

describe("route projection through the flight, with the real member loader", () => {
  it.each(["steward", "messages", "home"])("commits the same final %s projection as one fresh pass, in far fewer passes", async (view) => {
    vi.useFakeTimers();
    const results = {};
    for (const coalesced of [false, true]) {
      const loader = createMemberSessionLoader(stubClient(chapterRows()), USER);
      const shell = loader.loadShell();
      await vi.advanceTimersByTimeAsync(200);
      await shell;
      passes.count = 0;
      const { state, unsubscribe } = mountShell(loader, view, { coalesced });
      await settle(state);
      unsubscribe();
      const projected = passes.count;
      const fresh = loader.loadRoute(view);
      await vi.advanceTimersByTimeAsync(10);
      const last = state.commits.at(-1);
      expect(last).toBeDefined();
      expect(plain(last.data)).toBe(plain(await fresh));
      expect(last.revision).toBe(loader.revision);
      expect(loader.stateForRoute(view).status).toBe("loaded");
      results[coalesced ? "coalesced" : "today"] = { projected, data: plain(last.data) };
      loader.dispose();
    }
    expect(results.coalesced.data).toBe(results.today.data);
    // Home is mostly served by the shell's bootstrap read in this chapter.
    if (view !== "home") expect(results.coalesced.projected * 4).toBeLessThan(results.today.projected);
    expect(results.coalesced.projected).toBeLessThanOrEqual(Math.min(8, results.today.projected));
  });

  it("projects a change that lands while a pass is running, and commits nothing older after it", async () => {
    vi.useFakeTimers();
    const rows = chapterRows();
    const loader = createMemberSessionLoader(stubClient(rows), USER);
    const shell = loader.loadShell();
    await vi.advanceTimersByTimeAsync(200);
    await shell;
    const { state, unsubscribe } = mountShell(loader, "messages", { coalesced: true });
    // Mid-load: a saved change invalidates the messages and a live row arrives.
    await vi.advanceTimersByTimeAsync(12);
    rows["table:member_messages"] = [
      { id: "m-new", user_id: USER.id, conversation_id: "c0", body: "Saved while loading", created_at: iso(-1), sender: "steward" },
      ...rows["table:member_messages"],
    ];
    loader.invalidateResources(["table:member_messages"]);
    loader.noteLive("table:member_notifications", { id: "n-live", user_id: USER.id, kind: "messages", created_at: iso(-2), read_at: null });
    await settle(state);
    unsubscribe();
    const last = state.commits.at(-1).data;
    expect(JSON.stringify(last)).toContain("Saved while loading");
    expect(JSON.stringify(last)).toContain("n-live");
    // Every commit after the first one that shows the change still shows it.
    const firstWithChange = state.commits.findIndex((commit) => JSON.stringify(commit.data).includes("Saved while loading"));
    expect(firstWithChange).toBeGreaterThanOrEqual(0);
    for (const commit of state.commits.slice(firstWithChange)) expect(JSON.stringify(commit.data)).toContain("Saved while loading");
    expect(state.commits.at(-1).revision).toBe(loader.revision);
    loader.dispose();
  });

  it("re-projects a change that lands after the running pass finished reading the registry", async () => {
    vi.useFakeTimers();
    const loader = createMemberSessionLoader(stubClient(chapterRows()), USER);
    const shell = loader.loadShell();
    await vi.advanceTimersByTimeAsync(200);
    await shell;
    let landed = false;
    // A live row lands after the running pass read the registry, and its
    // render (the effect's request) runs before that pass commits, so the
    // request joins the running pass. Only the re-run can show the row.
    const afterRead = async ({ loader: current }) => {
      if (landed) return;
      landed = true;
      current.noteLive("table:member_notifications", { id: "n-late", user_id: USER.id, kind: "messages", created_at: iso(-3), read_at: null });
      await new Promise((resolve) => setTimeout(resolve, 5));
    };
    const { state, unsubscribe } = mountShell(loader, "messages", { coalesced: true, afterRead });
    await settle(state);
    unsubscribe();
    expect(landed).toBe(true);
    expect(JSON.stringify(state.commits.at(-1).data)).toContain("n-late");
    expect(state.commits.at(-1).revision).toBe(loader.revision);
    loader.dispose();
  });

  it("issues a saved change's fresh read at once while an older read of it is still held", async () => {
    vi.useFakeTimers();
    const rows = chapterRows();
    const held = { resource: null, release: null };
    const client = stubClient(rows, { held });
    const reads = vi.spyOn(client, "from");
    const loader = createMemberSessionLoader(client, USER);
    const shell = loader.loadShell();
    await vi.advanceTimersByTimeAsync(200);
    await shell;
    const { state, unsubscribe } = mountShell(loader, "messages", { coalesced: true });
    await settle(state);
    // A Retry starts a read of the messages that never answers, then a send
    // confirms and invalidates them again before that read settles.
    held.resource = "table:member_messages";
    loader.invalidateResources(["table:member_messages"]);
    await vi.advanceTimersByTimeAsync(20);
    expect(held.release).toBeTypeOf("function");
    const before = reads.mock.calls.filter(([table]) => table === "member_messages").length;
    rows["table:member_messages"] = [{ id: "m-sent", user_id: USER.id, conversation_id: "c0", body: "Sent while the old read hung", created_at: iso(-1), sender: "member" }, ...rows["table:member_messages"]];
    loader.invalidateResources(["table:member_messages"]);
    await vi.advanceTimersByTimeAsync(100);
    expect(reads.mock.calls.filter(([table]) => table === "member_messages").length).toBeGreaterThan(before);
    expect(JSON.stringify(state.commits.at(-1).data)).toContain("Sent while the old read hung");
    held.release();
    await settle(state);
    unsubscribe();
    expect(JSON.stringify(state.commits.at(-1).data)).toContain("Sent while the old read hung");
    expect(state.commits.at(-1).revision).toBe(loader.revision);
    loader.dispose();
  });

  it("keeps a slow cold route loading, not timed out, while it keeps making progress past the deadline", async () => {
    vi.useFakeTimers();
    // Posts and messages answer in 5 s; the reactions read over their ids is
    // only requested then and answers 6 s later. No read is ever 10 s old,
    // but the route takes 11 s. Each settle used to start a new pass and
    // restart the projection clock; a joined request restarts it too
    // (noteProjectionRequest), so no render shows a timeout in either mode.
    const slow = { "table:chapter_thread_posts": 5_000, "table:member_messages": 5_000, "table:chapter_task_messages": 5_000, "rpc:list_member_message_reactions": 6_000 };
    for (const coalesced of [false, true]) {
      const loader = createMemberSessionLoader(stubClient(chapterRows(), { latencyMs: (resource) => slow[resource] ?? null }), USER);
      const shell = loader.loadShell();
      await vi.advanceTimersByTimeAsync(200);
      await shell;
      const started = Date.now();
      const { state, unsubscribe } = mountShell(loader, "steward", { coalesced });
      await settle(state);
      unsubscribe();
      expect(Date.now() - started).toBeGreaterThan(10_000);
      expect(state.shown.filter((shown) => shown.status === "error")).toEqual([]);
      expect(loader.stateForRoute("steward").status).toBe("loaded");
      expect(state.commits.length).toBeGreaterThan(0);
      loader.dispose();
    }
  });

  it("answers a Retry-style caller only once its invalidated reads are projected", async () => {
    vi.useFakeTimers();
    const rows = chapterRows();
    const loader = createMemberSessionLoader(stubClient(rows), USER);
    const shell = loader.loadShell();
    await vi.advanceTimersByTimeAsync(200);
    await shell;
    const { state, projectRoute, unsubscribe } = mountShell(loader, "steward", { coalesced: true });
    await vi.advanceTimersByTimeAsync(8);
    // refresh(): invalidate first, then await projectRoute.
    rows["table:chapter_tasks"] = [{ id: "task-new", title: "Added by Retry", status: "backlog", order_index: 99, created_at: iso(0), updated_at: iso(0) }, ...rows["table:chapter_tasks"]];
    loader.invalidateResources(["table:chapter_tasks"]);
    let answered = false;
    const retried = projectRoute().then(() => { answered = true; });
    await settle(state);
    await retried;
    expect(answered).toBe(true);
    expect(JSON.stringify(state.commits.at(-1).data)).toContain("Added by Retry");
    unsubscribe();
    loader.dispose();
  });
});

describe("src/App.jsx wiring", () => {
  it("sends every route projection through the flight, keyed by loader, invalidations, member, route and epoch", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app).toContain("const [projectionFlight] = useState(createRouteProjectionFlight);");
    const wiring = app.slice(app.indexOf("const projectRoute = useCallback("), app.indexOf("[projectRouteOnce, projectionFlight]"));
    expect(wiring).toContain("memberLoaderRef.current?.noteProjectionRequest?.();");
    expect(wiring.indexOf("noteProjectionRequest")).toBeLessThan(wiring.indexOf("projectionFlight.request("));
    expect(wiring).toContain("() => projectRouteOnce(activeSession, routeView),");
    for (const field of ["loader: memberLoaderRef.current,", "invalidations: memberLoaderRef.current?.invalidations,", "userId: activeSession?.user?.id,", "view: routeView,", "epoch: projectionEpochRef.current,"]) {
      expect(wiring).toContain(field);
    }
    expect(app.match(/projectRouteOnce\(/g)).toHaveLength(1);
  });
});

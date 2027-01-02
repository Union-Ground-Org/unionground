// BUG-UNIONGROUND-WEB-ONE-FAILED-REFRESH-CLOSES-PAGE-AND-LOSES-TYPED-TEXT-20261224
// (#15812): the website reads an open Messages or Steward desk page again every
// 30 seconds. A conversation read that gets no answer keeps the page that is
// already drawn and says so. A first load that fails, a refused read and an
// answer that does not add up still close it.
import { afterEach, expect, it, vi } from "vitest";
import { createMemberSessionLoader } from "../src/lib/memberSessionLoader.js";
import { backend } from "./fixtures/memberConversationPages.js";

afterEach(() => { vi.useRealTimers(); });

const CONVERSATIONS = "member_conversations";
const SUMMARIES = "member_conversation_summaries";
const answer = (status, body) => () => new Response(typeof body === "string" ? body : JSON.stringify(body), {
  status, headers: { "Content-Type": typeof body === "string" ? "text/html" : "application/json" },
});
const NO_ANSWER = {
  "a server error": answer(500, { code: "XX000", message: "server trouble" }),
  "a statement time-out": answer(500, { code: "57014", message: "canceling statement due to statement timeout" }),
  "a gateway page": answer(502, "<html>Bad gateway</html>"),
  "too many requests": answer(429, { message: "Too many requests" }),
};
const REFUSED = {
  "a permission refusal": answer(403, { code: "42501", message: "permission denied" }),
  "an ended sign-in": answer(401, { code: "PGRST301", message: "JWT expired" }),
  "a gateway's 401 with no code": answer(401, { message: "Unauthorized" }),
};
const only = (table, reply) => (call) => (call.table === table ? reply() : null);
const refresh = (b, view) => b.loader.loadRoute(view, { force: true }).then(() => null, (error) => error);

it.each(["messages", "steward", "coordinator", "tasks", "hub"].flatMap((view) => [CONVERSATIONS, SUMMARIES]
  .flatMap((table) => Object.keys(NO_ANSWER).map((kind) => ({ view, table, kind })))))("$view stays through $kind on $table, and the next good read ends the notice", async ({ view, table, kind }) => {
  const b = backend(2, { role: "steward" });
  try {
    await b.loader.loadRoute(view);
    expect(b.loader.stateForRoute(view)).toEqual({ status: "loaded", error: "", refreshError: "" });
    expect(b.loader.conversationsStale).toBe(false);
    b.setIntercept(only(table, NO_ANSWER[kind]));
    expect(await refresh(b, view)).toBeTruthy();
    expect(b.loader.stateForRoute(view)).toMatchObject({ status: "loaded", error: "" });
    expect(b.loader.stateForRoute(view).refreshError).not.toBe("");
    // The rows on screen are old: nothing may certify their unread counts.
    expect(b.loader.conversationsStale).toBe(true);
    b.setIntercept(null);
    expect(await refresh(b, view)).toBeNull();
    expect(b.loader.stateForRoute(view)).toEqual({ status: "loaded", error: "", refreshError: "" });
    expect(b.loader.conversationsStale).toBe(false);
  } finally { b.loader.dispose(); }
});

it("keeps the page through a read that never answers, before and after its deadline", async () => {
  const b = backend(1, { loaderOptions: { loadDeadlineMs: 40 } });
  try {
    vi.useFakeTimers();
    await b.loader.loadRoute("messages");
    b.setIntercept((call) => (call.table === CONVERSATIONS ? new Promise(() => {}) : null));
    const outcome = refresh(b, "messages");
    await vi.advanceTimersByTimeAsync(20);
    expect(b.loader.stateForRoute("messages")).toMatchObject({ status: "loaded", refreshError: "" });
    await vi.advanceTimersByTimeAsync(20);
    expect(await outcome).toMatchObject({ name: "TimeoutError" });
    expect(b.loader.stateForRoute("messages").status).toBe("loaded");
    expect(b.loader.stateForRoute("messages").refreshError).toMatch(/timed out/);
    expect(b.loader.conversationsStale).toBe(true);
  } finally { b.loader.dispose(); }
});

it.each(Object.keys(NO_ANSWER))("a first load that meets %s still says that the page did not load", async (kind) => {
  const b = backend(1);
  b.setIntercept(only(CONVERSATIONS, NO_ANSWER[kind]));
  try {
    expect(await refresh(b, "messages")).toBeTruthy();
    expect(b.loader.stateForRoute("messages")).toMatchObject({ status: "error", refreshError: "" });
    expect(b.loader.conversationsStale).toBe(false);
  } finally { b.loader.dispose(); }
});

it("a page never read in full is a first load, also when another page was read before", async () => {
  const b = backend(1);
  try {
    await b.loader.loadRoute("today");
    b.setIntercept(only(CONVERSATIONS, NO_ANSWER["a server error"]));
    expect(await refresh(b, "messages")).toBeTruthy();
    expect(b.loader.stateForRoute("messages").status).toBe("error");
    expect(b.loader.stateForRoute("today").status).toBe("loaded");
  } finally { b.loader.dispose(); }
});

it.each([CONVERSATIONS, SUMMARIES].flatMap((table) => Object.keys(REFUSED).map((kind) => ({ table, kind }))))("$kind on $table closes the page, and a later failed read does not bring it back", async ({ table, kind }) => {
  const b = backend(2);
  try {
    await b.loader.loadRoute("messages");
    b.setIntercept(only(table, REFUSED[kind]));
    expect(await refresh(b, "messages")).toBeTruthy();
    expect(b.loader.stateForRoute("messages")).toMatchObject({ status: "error", refreshError: "" });
    b.setIntercept(only(table, NO_ANSWER["a server error"]));
    expect(await refresh(b, "messages")).toBeTruthy();
    expect(b.loader.stateForRoute("messages").status).toBe("error");
    b.setIntercept(null);
    expect(await refresh(b, "messages")).toBeNull();
    expect(b.loader.stateForRoute("messages")).toEqual({ status: "loaded", error: "", refreshError: "" });
  } finally { b.loader.dispose(); }
});

it("a refusal that follows a failed read with the same words closes the page", async () => {
  const b = backend(1);
  try {
    await b.loader.loadRoute("messages");
    b.setIntercept(only(CONVERSATIONS, answer(500, { code: "XX000", message: "no" })));
    await refresh(b, "messages");
    expect(b.loader.stateForRoute("messages").status).toBe("loaded");
    b.setIntercept(only(CONVERSATIONS, answer(403, { code: "42501", message: "no" })));
    await refresh(b, "messages");
    expect(b.loader.stateForRoute("messages").status).toBe("error");
  } finally { b.loader.dispose(); }
});

it("a conversation withdrawn while it is read closes the page until a good read", async () => {
  const b = backend(2);
  try {
    await b.loader.loadRoute("messages");
    b.setIntercept((call) => { if (call.table === SUMMARIES) b.own[1].user_id = "withdrawn"; return null; });
    expect(await refresh(b, "messages")).toMatchObject({ message: expect.stringContaining("incomplete count") });
    expect(b.loader.stateForRoute("messages").status).toBe("error");
    b.setIntercept(null);
    const fresh = await b.loader.loadRoute("messages", { force: true });
    expect(fresh.conversations.map((row) => row.id)).toEqual([b.own[0].id]);
    expect(b.loader.stateForRoute("messages").status).toBe("loaded");
  } finally { b.loader.dispose(); }
});

it("another sign-in starts with nothing kept", async () => {
  const b = backend(1);
  try {
    await b.loader.loadRoute("messages");
    const next = createMemberSessionLoader(b.client, { id: "someone-else" });
    expect(next.stateForRoute("messages").status).not.toBe("loaded");
    expect(next.conversationsStale).toBe(false);
    next.dispose();
  } finally { b.loader.dispose(); }
});

// A role given while Messages is open adds the staff task reads to the route.
// They are a first read of a part, not of the page.
it.each(["answers late", "never answers"])("a role added while Messages is open does not take the page away when the new read %s", async (kind) => {
  vi.useFakeTimers();
  let roles = ["member"];
  let release;
  const client = {
    from(table) {
      let query;
      query = new Proxy({}, { get(_target, key) {
        if (key !== "then") return () => query;
        const held = table === "chapter_task_comments" || table === "chapter_task_files" || table === "chapter_task_subtasks";
        const data = table === "member_profiles" ? { id: "member", chapter_id: "chapter" } : table === "member_roles" ? roles.map((role) => ({ role })) : [];
        return (resolve, reject) => (held ? new Promise((done) => { release = () => done({ data, error: null }); }) : Promise.resolve({ data, error: null })).then(resolve, reject);
      } });
      return query;
    },
    rpc: async () => ({ data: null, error: null }),
  };
  const loader = createMemberSessionLoader(client, { id: "member" }, { loadDeadlineMs: 40 });
  const seen = new Set();
  try {
    await loader.loadRoute("messages");
    expect(loader.stateForRoute("messages").status).toBe("loaded");
    loader.subscribe(() => seen.add(loader.stateForRoute("messages").status));
    roles = ["steward"];
    const outcome = loader.loadRoute("messages", { force: true }).then(() => null, (error) => error);
    await vi.advanceTimersByTimeAsync(20);
    expect(release).toBeTypeOf("function");
    if (kind === "never answers") {
      await vi.advanceTimersByTimeAsync(60);
      expect(await outcome).toBeTruthy();
      expect(loader.stateForRoute("messages").refreshError).toBe("Request timed out");
    }
    expect(loader.stateForRoute("messages").status).toBe("loaded");
    expect([...seen]).toEqual(["loaded"]);
  } finally { loader.dispose(); }
});

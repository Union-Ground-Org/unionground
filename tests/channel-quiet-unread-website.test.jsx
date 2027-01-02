import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createMemberSessionLoader } from "../src/lib/memberSessionLoader.js";
import { confirmedSpaceUnreadProjection, loadChannelUnreadOutsideWindow, loadChannelUnreadTarget, markChannelUnread } from "../src/features/messaging/channelUnread.js";
import { SPACE_READ_RESOURCES, spaceReadConfirmation } from "../src/features/messaging/confirmedUnread.js";
import { knownMemberInboxUnreadItems } from "../src/features/messaging/memberInboxUnreadItems.js";
import { countUnreadInboxItems } from "../src/features/messaging/unread.js";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { postgrestBooleanFilter } from "./fixtures/channelUnreadFilter.js";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function backend(role = "member") {
  const state = { cursor: "2026-12-04T00:00:00Z", failCount: false,
    spaces: [{ id: "quiet", name: "Quiet space" }, { id: "busy", name: "Busy space" }],
    threads: [{ id: "quiet-thread", space_id: "quiet", title: "Quiet thread" }, { id: "busy-thread", space_id: "busy", title: "Busy thread" }],
    posts: [{ id: "old-inbound", thread_id: "quiet-thread", author_id: "other", body: "Quiet latest inbound", created_at: "2026-12-01T12:00:00Z" },
      { id: "own", thread_id: "quiet-thread", author_id: "viewer", body: "Mine", created_at: "2026-12-03T12:00:00Z" },
      ...Array.from({ length: 1000 }, (_, i) => ({ id: `noise-${String(i).padStart(4, "0")}`, thread_id: "busy-thread", author_id: "other", body: "Busy post", created_at: "2026-12-11T12:00:00Z" }))],
    calls: [] };
  const client = {
    from(table) {
      const methods = [];
      const query = new Proxy({}, { get(_target, key) {
        if (key === "then") return (resolve, reject) => {
          state.calls.push({ table, methods });
          const counting = methods.some(([name, args]) => name === "select" && args[1]?.count === "exact");
          if (counting && state.failCount) return Promise.resolve({ data: null, count: null, error: { code: "42501", message: "post read refused" } }).then(resolve, reject);
          let rows = table === "member_profiles" ? [{ id: "viewer", first_name: "Ada", full_name: "Ada Member", chapter_id: "chapter" }]
            : table === "member_roles" ? [{ user_id: "viewer", role }]
              : table === "chapter_spaces" ? state.spaces
                : table === "chapter_threads" ? state.threads
                  : table === "chapter_thread_posts" ? state.posts.filter(p => state.threads.some(t => t.id === p.thread_id && state.spaces.some(s => s.id === t.space_id)))
                    : table === "chapter_space_reads" ? [{ user_id: "viewer", space_id: "quiet", last_read_at: state.cursor }, { user_id: "viewer", space_id: "busy", last_read_at: "2026-12-12T00:00:00Z" }] : [];
          const orders = [];
          let limit = Infinity;
          for (const [name, args] of methods) {
            if (name === "eq") rows = rows.filter(row => args[0] === "chapter_threads.space_id"
              ? state.threads.some(t => t.id === row.thread_id && t.space_id === args[1]) : row[args[0]] === args[1]);
            if (name === "in") rows = rows.filter(row => args[1].includes(row[args[0]]));
            if (name === "is" && !args[0].includes(".")) rows = rows.filter(row => row[args[0]] == null);
            if (name === "gt") rows = rows.filter(row => row[args[0]] > args[1]);
            if (name === "or") rows = rows.filter(row => postgrestBooleanFilter(row, args[0]));
            if (name === "order") orders.push(args);
            if (name === "limit") limit = args[0];
          }
          const count = rows.length;
          rows = [...rows].sort((a, b) => {
            for (const [name, options] of orders) {
              const cmp = a[name] < b[name] ? -1 : a[name] > b[name] ? 1 : 0;
              if (cmp) return options?.ascending === false ? -cmp : cmp;
            }
            return 0;
          }).slice(0, Math.min(limit, 1000));
          return Promise.resolve({ data: methods.some(([name]) => name === "single") ? rows[0] : rows, error: null, ...(counting ? { count } : {}) }).then(resolve, reject);
        };
        return (...args) => { methods.push([key, args]); return query; };
      } });
      return query;
    },
    async rpc(name) {
      if (name === "mark_chapter_space_unread_top_level") state.cursor = "2026-12-01T11:59:59.999Z";
      if (name === "get_my_channel_blocks") return { data: { people: [], official: [], chapterId: "chapter" }, error: null };
      return { data: null, error: null };
    },
  };
  const loader = createMemberSessionLoader(client, { id: "viewer" });
  const reload = () => { loader.invalidateResources(["table:chapter_space_reads", "table:chapter_thread_posts", "table:chapter_spaces"]); return loader.loadRoute("messages"); };
  const thread = data => data.product.spaces.find(s => s.id === "quiet")?.threads.find(t => t.id === "quiet-thread");
  const unread = async () => {
    const target = await loadChannelUnreadTarget(client, "quiet", "viewer");
    await markChannelUnread(client, "quiet");
    loader.confirmProjection(spaceReadConfirmation("quiet"), SPACE_READ_RESOURCES, confirmedSpaceUnreadProjection("quiet", target.thread_id));
    return reload();
  };
  return { state, loader, client, reload, thread, unread };
}

it.each([["en", false, "member"], ["es", true, "steward"]])("keeps a quiet channel unread after a good cursor reload outside the 999-post window (%s, alternate %s, %s)", async (lang, alt, role) => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline fixture")));
  const b = backend(role);
  try {
    const before = await b.loader.loadRoute("messages");
    expect(b.thread(before).posts).toHaveLength(0);
    expect(b.thread(before).unreadCount).toBe(0);
    const data = await b.unread();
    expect(data.product.channelsDegraded).toBe(false);
    expect(b.thread(data).unreadCount).toBe(1);
    expect(countUnreadInboxItems(knownMemberInboxUnreadItems(data))).toBe(1);
    render(<LanguageProvider lang={lang}><MessagesView alt={alt} desktop data={data} onCatchUpRead={vi.fn()} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: catalogue[lang]["catchUp.buttonCount.one"] }));
    expect(within(screen.getByRole("dialog")).getByText("Quiet latest inbound")).toBeInTheDocument();
    await act(async () => {});
    b.state.cursor = "2026-12-04T00:00:00Z";
    expect(b.thread(await b.reload()).unreadCount).toBe(0);
    // A current access read wins over the earlier confirmed unread and target.
    b.state.spaces = b.state.spaces.filter(s => s.id !== "quiet");
    expect((await b.reload()).product.spaces.some(s => s.id === "quiet")).toBe(false);
  } finally { b.loader.dispose(); }
});

it("treats a refused quiet-count read as degraded, rather than a successful zero", async () => {
  const b = backend();
  try {
    await b.loader.loadRoute("messages");
    b.state.failCount = true;
    const data = await b.unread();
    expect(data.product.channelsDegraded).toBe(true);
    expect(data.product.channelSpacesRead).toBe(true);
  } finally { b.loader.dispose(); }
});

it("counts multiple older inbound rows, includes removed authors, and never counts the viewer's own posts", async () => {
  const b = backend();
  try {
    b.state.posts.push({ id: "removed-author", thread_id: "quiet-thread", author_id: null, body: "Another inbound", created_at: "2026-12-01T12:00:00Z" });
    const data = await b.unread();
    expect(b.thread(data).unreadCount).toBe(2);
    expect(b.thread(data).posts).toHaveLength(0);
    expect(b.state.calls.some(call => call.methods.some(([name, args]) => name === "select" && args[1]?.count === "exact"))).toBe(true);
  } finally { b.loader.dispose(); }
});

it("conceals a previously shown quiet preview when its recount is refused, and a good deleted-post reading wins", async () => {
  const b = backend();
  const node = data => <LanguageProvider lang="en"><MessagesView desktop data={data} onCatchUpRead={vi.fn()} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} /></LanguageProvider>;
  try {
    const data = await b.unread();
    const view = render(node(data));
    fireEvent.click(await screen.findByRole("button", { name: catalogue.en["catchUp.buttonCount.one"] }));
    expect(within(screen.getByRole("dialog")).getByText("Quiet latest inbound")).toBeInTheDocument();
    b.state.failCount = true;
    view.rerender(node(await b.reload()));
    await act(async () => {});
    expect(screen.queryByText("Quiet latest inbound")).toBeNull();
    expect(screen.queryByRole("heading", { name: catalogue.en["catchUp.doneTitle"] })).toBeNull();
    b.state.failCount = false;
    b.state.posts[0].deleted_at = "2026-12-12T00:00:00Z";
    const deleted = await b.reload();
    expect(b.thread(deleted).unreadCount).toBe(0);
    expect(b.thread(deleted).latestUnreadPost).toBeNull();
    view.rerender(node(deleted));
    // A recount was refused during this stack, which the
    // panel says it left out, so the ending is not All caught up.
    expect(await screen.findByRole("heading", { name: catalogue.en["catchUp.doneIncompleteTitle"] })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: catalogue.en["catchUp.doneTitle"] })).toBeNull();
  } finally { b.loader.dispose(); }
});

const countClient = (answer) => {
  const query = new Proxy({}, { get: (_obj, key) => key === "then" ? (...args) => Promise.resolve(answer).then(...args) : () => query });
  return { from: table => table === "chapter_threads" ? countClient({ data: [{ id: "t", space_id: "s" }], error: null }).from("posts") : query };
};
const outside = client => loadChannelUnreadOutsideWindow(client, [{ id: "t", space_id: "s" }], [{ id: "s" }], () => null, "viewer", { createdAt: "2026-12-01T00:00:00Z" });
it.each([null, -1, 1.5])("does not accept an unproven exact count (%s)", async count => {
  expect((await outside(countClient({ data: [], count, error: null }))).degraded).toBe(true);
});
it.each([{ thread_id: "other", author_id: "other" }, { thread_id: "t", author_id: "viewer" }])("does not accept a foreign or own preview as the unread target (%j)", async post => {
  const result = await outside(countClient({ data: [post], count: 1, error: null }));
  expect(result.degraded).toBe(true);
  expect(result.byThread.size).toBe(0);
});
it("bounds the recount and drops a response that arrives after its deadline", async () => {
  vi.useFakeTimers();
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  try {
    const work = outside(countClient(pending));
    await vi.advanceTimersByTimeAsync(10000);
    const answer = await work;
    expect(answer.degraded).toBe(true);
    finish({ data: [{ thread_id: "t", author_id: "other" }], count: 1, error: null });
    await Promise.resolve();
    expect(answer.byThread.size).toBe(0);
  } finally { vi.useRealTimers(); }
});

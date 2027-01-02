import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createMemberSessionLoader } from "../src/lib/memberSessionLoader.js";
import { markChapterSpaceRead } from "../src/lib/memberApi.js";
import { loadChannelThreadLanding } from "../src/features/connectedWorkflows/landing.js";
import { confirmedSpaceUnreadProjection, loadChannelUnreadTarget, markChannelUnread } from "../src/features/messaging/channelUnread.js";
import { confirmedSpaceReadProjection, SPACE_READ_RESOURCES, spaceReadConfirmation } from "../src/features/messaging/confirmedUnread.js";
import { knownMemberInboxUnreadItems } from "../src/features/messaging/memberInboxUnreadItems.js";
import { countUnreadInboxItems } from "../src/features/messaging/unread.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { postgrestBooleanFilter } from "./fixtures/channelUnreadFilter.js";

const quiet = "11111111-1111-4111-8111-111111111111";
const space = "22222222-2222-4222-8222-222222222222";
const before = "2026-12-01T00:00:00Z";
const readAt = "2026-12-12T00:00:00Z";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); window.history.replaceState({}, "", "/m"); });

function backend({ full = true, role = "member" } = {}) {
  const state = { cursor: readAt, failPosts: false, failThreads: false, failCursor: false, holdCount: null, delaySeed: null, calls: [],
    spaces: [{ id: space, name: "Quiet space" }, { id: "busy", name: "Busy space" }],
    threads: [...Array.from({ length: 200 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      space_id: "busy", title: `Busy thread ${index}`, kind: "issue", status: "open", created_at: "2026-12-11T00:00:00Z", updated_at: "2026-12-11T00:00:00Z" })),
    { id: quiet, space_id: space, title: "Quiet rank 201", kind: "issue", status: "open", created_at: before, updated_at: before }],
    posts: [{ id: "old-inbound", thread_id: quiet, author_id: null, body: "Older inbound", created_at: "2026-12-01T12:00:00Z" },
      { id: "own", thread_id: quiet, author_id: "viewer", body: "Mine", created_at: "2026-12-01T13:00:00Z" },
      { id: "latest-inbound", thread_id: quiet, author_id: "other", body: "Quiet newest inbound", created_at: "2026-12-02T12:00:00Z" },
      ...Array.from({ length: full ? 1000 : 1 }, (_, index) => ({ id: `noise-${String(index).padStart(4, "0")}`, thread_id: "00000000-0000-4000-8000-000000000000",
        author_id: "other", body: "Busy post", created_at: "2026-12-11T12:00:00Z" }))] };
  const client = {
    from(table) {
      const methods = [];
      const query = new Proxy({}, { get(_target, key) {
        if (key === "then") return (resolve, reject) => (async () => {
          state.calls.push({ table, methods });
          const columns = methods.find(([name]) => name === "select")?.[1]?.[0] ?? "";
          const counting = methods.some(([name, args]) => name === "select" && args[1]?.count === "exact");
          if (counting) state.onCount?.();
          if (table === "chapter_threads" && state.delaySeed && !methods.some(([name]) => name === "eq")) await state.delaySeed;
          if (table === "chapter_thread_posts" && counting && state.holdCount) await state.holdCount;
          if ((table === "chapter_thread_posts" && state.failPosts) || (table === "chapter_threads" && state.failThreads)
            || (table === "chapter_space_reads" && state.failCursor)) return { data: null, error: { code: "42501", message: "current read refused" } };
          let rows = table === "member_profiles" ? [{ id: "viewer", first_name: "Ada", full_name: "Ada Member", chapter_id: "chapter" }]
            : table === "member_roles" ? [{ user_id: "viewer", role }]
              : table === "chapter_spaces" ? state.spaces
                : table === "chapter_threads" ? state.threads
                  : table === "chapter_thread_posts" ? state.posts.filter(post => state.threads.some(thread => thread.id === post.thread_id && state.spaces.some(s => s.id === thread.space_id && !s.archived_at)))
                    : table === "chapter_space_reads" ? [{ user_id: "viewer", space_id: space, last_read_at: state.cursor }, { user_id: "viewer", space_id: "busy", last_read_at: readAt }] : [];
          const field = (row, name) => name === "chapter_threads.space_id" ? state.threads.find(t => t.id === row.thread_id)?.space_id : row[name];
          const orders = []; let limit = Infinity;
          for (const [name, args] of methods) {
            if (name === "eq") rows = rows.filter(row => field(row, args[0]) === args[1]);
            if (name === "in") rows = rows.filter(row => args[1].includes(field(row, args[0])));
            if (name === "is" && !args[0].includes(".")) rows = rows.filter(row => row[args[0]] == null);
            if (name === "gt") rows = rows.filter(row => row[args[0]] > args[1]);
            if (name === "or") rows = rows.filter(row => postgrestBooleanFilter(row, args[0]));
            if (name === "order") orders.push(args);
            if (name === "limit") limit = args[0];
          }
          const count = rows.length;
          rows = [...rows].sort((a, b) => {
            for (const [name, options] of orders) { const cmp = a[name] < b[name] ? -1 : a[name] > b[name] ? 1 : 0; if (cmp) return options?.ascending === false ? -cmp : cmp; }
            return 0;
          }).slice(0, Math.min(limit, 1000));
          if (table === "chapter_thread_posts" && columns.includes("chapter_threads!inner")) rows = rows.map(row => ({ ...row, chapter_threads: state.threads.find(t => t.id === row.thread_id) }));
          return { data: methods.some(([name]) => name === "single" || name === "maybeSingle") ? rows[0] ?? null : rows, error: null, ...(counting ? { count } : {}) };
        })().then(resolve, reject);
        return (...args) => { methods.push([key, args]); return query; };
      } });
      return query;
    },
    async rpc(name) {
      if (name === "mark_chapter_space_unread_top_level") state.cursor = "2026-12-02T11:59:59.999Z";
      if (name === "mark_chapter_space_read") state.cursor = readAt;
      if (name === "get_my_chapter_memberships") return { data: [{ chapterId: "chapter", organizationId: "org", selected: true, roles: [role] }], error: null };
      if (name === "get_my_channel_blocks") return { data: { people: [], official: [], chapterId: "chapter" }, error: null };
      return { data: null, error: null };
    },
  };
  let loader = createMemberSessionLoader(client, { id: "viewer" });
  const reload = () => { loader.invalidateResources(["table:chapter_space_reads", "table:chapter_thread_posts", "table:chapter_spaces", "table:chapter_threads"]); return loader.loadRoute("messages"); };
  return { state, client, get loader() { return loader; }, reload,
    async fresh() { loader.dispose(); loader = createMemberSessionLoader(client, { id: "viewer" }); return loader.loadRoute("messages"); } };
}
const total = data => countUnreadInboxItems(knownMemberInboxUnreadItems(data));
const allTopics = data => [...data.product.spaces.flatMap(s => s.threads), ...(data.product.unreadThreads ?? [])];

it.each([false, true].flatMap(full => [false, true].flatMap(alt => ["direct", "older"].map(entry => ({ full, alt, entry, lang: alt ? "es" : "en" })))))("keeps authorized rank-201 unread after $entry entry, full=$full alternate=$alt", async ({ full, alt, entry, lang }) => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline fixture")));
  const b = backend({ full, role: alt ? "steward" : "member" });
  let data = await b.loader.loadRoute("messages"), view, immediate;
  try {
    expect(data.product.spaces.flatMap(s => s.threads)).toHaveLength(200);
    expect(data.product.chapterThreadWindow).toHaveLength(200);
    expect(b.state.calls.filter(call => call.table === "chapter_thread_posts" && call.methods.some(([name, args]) => name === "select" && args[1]?.count === "exact"))).toHaveLength(5);
    const node = () => <LanguageProvider lang={lang}><ProductHubView data={data} alt={alt} connectionClient={b.client} channelControlsClient={b.client}
      messagingApi={{ loadChannelLanding: ref => loadChannelThreadLanding(b.client, ref, { userId: "viewer" }) }}
      onReadSpace={async id => { await markChapterSpaceRead(b.client, id); }} onUnreadSpace={async (id, target) => {
        await markChannelUnread(b.client, id);
        const apply = confirmedSpaceUnreadProjection(id, target.thread_id, target);
        b.loader.confirmProjection(spaceReadConfirmation(id), SPACE_READ_RESOURCES, apply);
        data = apply(data); immediate = data; view.rerender(node());
        data = await b.reload(); view.rerender(node());
        return "marked";
      }} onSendPost={vi.fn()} /></LanguageProvider>;
    window.history.replaceState({}, "", entry === "direct" ? `/m/organize?thread=${quiet}` : "/m/organize");
    view = render(node());
    if (entry === "older") {
      fireEvent.click(await screen.findByRole("button", { name: catalogue[lang]["hub.organize.threadHistoryOpen"] }));
      fireEvent.click(await screen.findByRole("button", { name: /Quiet rank 201/ }));
    }
    fireEvent.click(await screen.findByRole("button", { name: catalogue[lang]["markUnread.button"] }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Quiet rank 201" })).toBeNull());
    expect(total(immediate)).toBe(1);
    expect(total(data)).toBe(1);
    expect(data.product.channelsDegraded).toBe(false);
    expect(allTopics(data).find(t => t.id === quiet)).toMatchObject({ unreadCount: 1, latestUnreadPost: { body: "Quiet newest inbound" } });
    data = await b.fresh();
    expect(total(data)).toBe(1);
    expect(data.product.spaces.flatMap(s => s.threads)).toHaveLength(200);
    cleanup();
    let messages;
    const inbox = () => <LanguageProvider lang={lang}><MessagesView data={data} alt={alt} desktop onReadConversation={vi.fn()} onReadBroadcast={vi.fn()}
      onCatchUpRead={async target => {
        expect(target).toMatchObject({ kind: "channel", id: space });
        await markChapterSpaceRead(b.client, space);
        data = confirmedSpaceReadProjection(space, readAt)(data);
        expect(total(data)).toBe(0);
        data = await b.reload(); messages.rerender(inbox()); return { status: "committed" };
      }} /></LanguageProvider>;
    messages = render(inbox());
    fireEvent.click(await screen.findByRole("button", { name: catalogue[lang]["catchUp.buttonCount.one"] }));
    expect(within(screen.getByRole("dialog")).getByText("Quiet newest inbound")).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["catchUp.markRead"] })));
    expect(await screen.findByRole("heading", { name: catalogue[lang]["catchUp.doneTitle"] })).toBeInTheDocument();
    expect(total(await b.fresh())).toBe(0);
  } finally { b.loader.dispose(); }
});

it.each([250, 9000, 9750])("returns a degraded fallback inside the original deadline after a %sms seed and stalled recount", async seedMs => {
  vi.useFakeTimers();
  const b = backend();
  b.state.threads.splice(1, 1); // Include quiet without removing the busy posts' thread.
  b.state.cursor = before;
  let finishSeed, finishCount;
  b.state.delaySeed = new Promise(resolve => { finishSeed = resolve; });
  b.state.holdCount = new Promise(resolve => { finishCount = resolve; });
  let answer;
  const work = b.loader.loadRoute("messages").then(data => { answer = { data }; }, error => { answer = { error }; });
  try {
    await vi.advanceTimersByTimeAsync(seedMs);
    finishSeed();
    await vi.advanceTimersByTimeAsync(9750 - seedMs);
    expect(answer?.error).toBeUndefined();
    expect(answer?.data?.product.channelsDegraded).toBe(true);
    expect(total(answer.data)).toBe(0);
    finishCount();
    await vi.advanceTimersByTimeAsync(0);
    await work;
    expect(answer.data.product.channelsDegraded).toBe(true);
  } finally { finishSeed(); finishCount(); b.loader.dispose(); }
});

it.each(["space revoked", "thread revoked", "post deleted", "posts refused", "threads refused", "cursor refused"])("fresh rank-201 authority wins over a confirmed mark: %s", async change => {
  const b = backend();
  try {
    await b.loader.loadRoute("messages");
    const target = await loadChannelUnreadTarget(b.client, space, "viewer");
    await markChannelUnread(b.client, space);
    b.loader.confirmProjection(spaceReadConfirmation(space), SPACE_READ_RESOURCES, confirmedSpaceUnreadProjection(space, quiet, target));
    expect(total(await b.reload())).toBe(1);
    // Keep the confirmation alive with a refused cursor, while independent
    // current metadata proves the thread/space gone or its post deleted.
    if (change === "space revoked") { b.state.spaces = b.state.spaces.filter(row => row.id !== space); b.state.failCursor = true; }
    if (change === "thread revoked") { b.state.threads = b.state.threads.filter(row => row.id !== quiet); b.state.failCursor = true; }
    if (change === "post deleted") b.state.posts.find(row => row.id === "latest-inbound").deleted_at = readAt;
    if (change === "posts refused") b.state.failPosts = true;
    if (change === "threads refused") b.state.failThreads = true;
    if (change === "cursor refused") b.state.failCursor = true;
    const data = await b.reload();
    expect(total(data)).toBe(0);
    if (change.includes("refused") || change.includes("revoked")) expect(data.product.channelsDegraded).toBe(true);
    else expect(data.product.channelsDegraded).toBe(false);
    if (change === "space revoked" || change === "thread revoked" || change === "post deleted") expect(allTopics(data).some(row => row.id === quiet && row.unreadCount > 0)).toBe(false);
    if (change.includes("refused")) {
      render(<LanguageProvider lang="en"><MessagesView data={data} desktop onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} onCatchUpRead={vi.fn()} /></LanguageProvider>);
      fireEvent.click(screen.getByRole("button", { name: catalogue.en["catchUp.buttonUnknown"] }));
      expect(screen.queryByText("Quiet newest inbound")).toBeNull();
      expect(screen.queryByText(catalogue.en["catchUp.doneNothing"])).toBeNull();
    }
  } finally { b.loader.dispose(); }
});

it("pages authoritative unread posts past 1000 without a request per thread", async () => {
  const b = backend(); b.state.cursor = before;
  b.state.posts.push(...Array.from({ length: 1200 }, (_, index) => ({ id: `incoming-${String(index).padStart(4, "0")}`,
    thread_id: quiet, author_id: "other", body: "Older unread", created_at: "2026-12-01T14:00:00Z" })));
  try {
    const data = await b.loader.loadRoute("messages");
    expect(data.product.channelsDegraded).toBe(false);
    expect(allTopics(data).find(row => row.id === quiet)).toMatchObject({ unreadCount: 1202, latestUnreadPost: { id: "latest-inbound" } });
    const reads = b.state.calls.filter(call => call.methods.some(([name, args]) => name === "select" && args[1]?.count === "exact"));
    expect(reads).toHaveLength(7); // Four empty batches, three pages for quiet.
    expect(reads.every(call => call.methods.some(([name, args]) => name === "limit" && args[0] === 501))).toBe(true);
  } finally { b.loader.dispose(); }
});

it("a count completing after departure cannot restore a removed space in a replacement loader", async () => {
  vi.useFakeTimers();
  const b = backend(); b.state.cursor = before;
  let finish, counted;
  const started = new Promise(resolve => { counted = resolve; });
  b.state.onCount = counted;
  b.state.holdCount = new Promise(resolve => { finish = resolve; });
  const pending = b.loader.loadRoute("messages");
  try {
    await started;
    await vi.advanceTimersByTimeAsync(2001);
    const old = await pending;
    expect(old.product.channelsDegraded).toBe(true);
    b.state.spaces = b.state.spaces.filter(row => row.id !== space); b.state.holdCount = null;
    const current = await b.fresh();
    finish(); await vi.advanceTimersByTimeAsync(0);
    expect(current.product.spaces.some(row => row.id === space)).toBe(false);
    expect(allTopics(current).some(row => row.id === quiet)).toBe(false);
    expect(total(current)).toBe(0);
  } finally { finish(); b.loader.dispose(); }
});

it("a confirmed read clears only its supplemental space and leaves other authorized unread alone", () => {
  const data = { member: { id: "viewer" }, product: { spaces: [{ id: space }, { id: "other" }],
    unreadThreads: [{ id: quiet, space_id: space, unreadCount: 2, posts: [] }, { id: "other-thread", space_id: "other", unreadCount: 4, posts: [] }] } };
  const apply = confirmedSpaceReadProjection(space, readAt);
  const updated = apply(data);
  expect(updated.product.unreadThreads.map(row => row.unreadCount)).toEqual([0, 4]);
  const revoked = { product: { spaces: [] } };
  expect(apply(revoked)).toBe(revoked);
});

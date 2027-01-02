import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemberSessionLoader } from "../src/lib/memberSessionLoader.js";
import { confirmPeerContactReadWrites } from "../src/features/messaging/confirmedPeerReadState.js";
import { blocksInChapter, channelBlocksProjection, followChannelBlocks } from "../src/features/messaging/blockedChannelPosts.js";
import { loadChannelThreadLanding } from "../src/features/connectedWorkflows/landing.js";
import { channelHistoryApi, loadEarlierChannelPosts } from "../src/features/messaging/channelHistory.js";
import { confirmedSpaceUnreadProjection, loadChannelUnreadOutsideWindow, loadChannelUnreadTarget } from "../src/features/messaging/channelUnread.js";
import { confirmedSpaceReadProjection } from "../src/features/messaging/confirmedUnread.js";
import { knownMemberInboxUnreadItems } from "../src/features/messaging/memberInboxUnreadItems.js";
import { ChannelReplyReader, ReplyThreadsList } from "../src/features/messaging/ReplyThreads.jsx";
import { LaterList } from "../src/features/messaging/LaterList.jsx";
import AltChapterPage from "../src/alt/record/AltChapterPage.jsx";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { postgrestBooleanFilter } from "./fixtures/channelUnreadFilter.js";

// These run with the read switched on, as the migration that adds the function
// ships it; tests/blocked-channel-posts-asleep.test.js covers it switched off.
await vi.hoisted(async () => {
  const { CHANNEL_BLOCK_READS } = await import("../src/features/messaging/channelBlockReads.js");
  if (!CHANNEL_BLOCK_READS.length) CHANNEL_BLOCK_READS.push("rpc:get_my_channel_blocks");
});

// #15989: what a person who blocked somebody sees in chapter channels on the
// website. Two people share one name, so nothing here may go by the name.
// Fictional Tamarack people only.
const id = (number) => `00000000-0000-4000-8000-00000000000${number}`;
const [ME, BLOCKED, NAMESAKE, OFFICER] = [id(1), id(2), id(3), id(4)];
const SECRET = "Words of the blocked person";
const post = (key, author, minute, extra = {}) => ({
  id: key, thread_id: "thread-1", chapter_id: "chapter", author_id: author, author_name: "Pat Tamarack", author_initials: "PT", author_role: null,
  written_in_office: false, body: `Post ${key}`, body_es: null, parent_post_id: null, deleted_at: null, mentioned_user_ids: [],
  created_at: `2026-12-24T14:${minute}:00.000Z`, ...extra,
});
const posts = () => [
  post("p1", NAMESAKE, 10),
  post("p2", OFFICER, 11, { body: "Notice of the officer", written_in_office: true }),
  post("p3", BLOCKED, 12, { body: SECRET, body_es: "Palabras de la persona bloqueada" }),
];

function backend({ people = [BLOCKED], official = [], missing = false, fails = false, marks = false, rows = posts(), threadId = "thread-1" } = {}) {
  const state = { people, official, missing, fails, rows, calls: [], asks: 0, answer: undefined, wait: null, next: [] };
  const tables = () => ({
    member_profiles: [{ id: ME, first_name: "Ada", full_name: "Ada Member", chapter_id: "chapter" }],
    member_roles: [{ user_id: ME, role: "member" }],
    chapter_spaces: [{ id: "space-1", name: "Safety", visibility: "chapter", archived_at: null }],
    chapter_threads: [{ id: threadId, space_id: "space-1", chapter_id: "chapter", title: "Loading dock", kind: "topic", status: "open", created_at: "2026-12-01T12:00:00Z", updated_at: "2026-12-24T14:12:00Z" }],
    chapter_thread_posts: state.rows,
    ...(marks && {
      member_saved_messages: [{ id: "saved-1", owner_id: ME, source_kind: "channel", channel_post_id: "p3", saved_at: "2026-12-24T15:00:00Z" }],
      member_message_reminders: [{ id: "reminder-1", owner_id: ME, source_kind: "channel", channel_post_id: "p3", status: "pending", remind_at: "2026-12-26T15:00:00Z" }],
    }),
  });
  const client = {
    from(table) {
      const methods = [];
      const query = new Proxy({}, { get(_target, key) {
        if (key !== "then") return (...args) => { methods.push([key, args]); return query; };
        return (resolve, reject) => {
          state.calls.push({ table, methods });
          let rows = [...(tables()[table] ?? [])];
          let limit = 1000;
          for (const [name, args] of methods) {
            if (name === "eq" && !args[0].includes(".")) rows = rows.filter((row) => row[args[0]] === args[1]);
            if (name === "in") rows = rows.filter((row) => args[1].includes(row[args[0]]));
            if (name === "is" && !args[0].includes(".")) rows = rows.filter((row) => row[args[0]] == null);
            if (name === "gt") rows = rows.filter((row) => row[args[0]] > args[1]);
            if (name === "or") rows = rows.filter((row) => postgrestBooleanFilter(row, args[0]));
            if (name === "limit") limit = args[0];
          }
          if (table === "chapter_thread_posts") rows.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
          const one = methods.some(([name]) => name === "single" || name === "maybeSingle");
          return Promise.resolve({ data: one ? rows[0] ?? null : rows.slice(0, limit), error: null, count: rows.length }).then(resolve, reject);
        };
      } });
      return query;
    },
    async rpc(name) {
      if (name === "get_message_landing_context") return { data: { available: true }, error: null };
      if (name !== "get_my_channel_blocks") return { data: null, error: null };
      state.asks += 1;
      if (state.next.length) return state.next.shift();
      if (state.wait) return state.wait;
      if (state.answer !== undefined) return { data: state.answer, error: null };
      if (state.missing) return { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
      if (state.fails) return { data: null, error: { code: "57014", message: "canceling statement" } };
      return { data: { people: state.people, official: state.official, chapterId: "chapter" }, error: null };
    },
  };
  return { state, client };
}

let loaders = [];
async function load(options, route = "messages") {
  const b = backend(options);
  const loader = createMemberSessionLoader(b.client, { id: ME });
  loaders.push(loader);
  const data = await loader.loadRoute(route);
  const threadOf = (value) => value.product.spaces[0].threads[0];
  return { ...b, loader, data, threadOf, thread: threadOf(data) };
}

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline fixture"))); });
afterEach(() => { cleanup(); loaders.forEach((loader) => loader.dispose()); loaders = []; vi.unstubAllGlobals(); delete Element.prototype.scrollIntoView; window.history.replaceState({}, "", "/m"); });

const wrap = (lang, node) => <LanguageProvider lang={lang}>{node}</LanguageProvider>;
const hub = { roles: [], conversations: [], broadcasts: [] };
function openThread(lang, data, api = {}) {
  window.history.replaceState({}, "", "/m/organize?thread=thread-1");
  render(wrap(lang, <ProductHubView data={{ ...hub, ...data, member: { id: ME, initials: "AM", fullName: "Ada Member" }, product: { documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [], ...data.product } }}
    onSendPost={vi.fn()} onCreateTask={vi.fn()} onCreateSpace={vi.fn()} onCreateThread={vi.fn()}
    messagingApi={{ toggleReaction: vi.fn(), toggleSaved: vi.fn(), remind: vi.fn(), loadChannelLanding: vi.fn(), ...api }} />));
  return screen.findByRole("dialog", { name: "Loading dock" });
}

describe("the website's own reads", () => {
  it("sets the blocked person's words and name aside, by person and not by name, and counts them nowhere", async () => {
    const { data, thread } = await load();
    expect(thread.posts.map((row) => [row.id, row.body, Boolean(row.withheld)])).toEqual([["p1", "Post p1", false], ["p2", "Notice of the officer", false], ["p3", "", true]]);
    expect(thread.posts[2]).toMatchObject({ author_name: null, author_initials: null, body_es: null });
    expect(thread.unreadCount).toBe(2);
    expect(knownMemberInboxUnreadItems(data).find((item) => item.type === "channel").unread).toBe(2);
    expect(data.product).toMatchObject({ channelsDegraded: false, channelBlocks: { people: [BLOCKED] } });
  });

  it("keeps an office holder's earlier, unmarked post", async () => {
    const rows = [post("p4", BLOCKED, 20, { written_in_office: null })];
    expect((await load({ rows })).thread.posts[0].withheld).toBeTruthy();
    expect((await load({ rows, official: [BLOCKED] })).thread.posts[0].withheld).toBeUndefined();
  });

  // Written this month by a Grievance coordinator who has since left the office: no label, no office mark.
  it("keeps a notice written as staff after the office ended, in the list, the counts and the unread lookup", async () => {
    const rows = [post("staff", BLOCKED, 20, { written_in_office: null, written_as_staff: true }), post("plain", BLOCKED, 21, { written_in_office: null, written_as_staff: false })];
    const { data, thread, client } = await load({ rows });
    expect(thread.posts.map((row) => Boolean(row.withheld))).toEqual([false, true]);
    expect(thread.unreadCount).toBe(1);
    expect((await loadChannelUnreadTarget(client, "space-1", ME, data.product.channelBlocks)).id).toBe("staff");
    const page = await loadEarlierChannelPosts(client, { threadId: "thread-1", before: { createdAt: "2026-12-24T15:00:00.000Z", id: "z" }, userId: ME });
    expect(followChannelBlocks(page.posts, data.product.channelBlocks).map((row) => [row.written_as_staff, Boolean(row.withheld)])).toEqual([[true, false], [false, true]]);
  });

  // The function is live on every site: an answer without it, or one that is not two lists of ids, tells nothing.
  it.each([
    ["the function is not found", { missing: true }],
    ["no answer", { answer: null }],
    ["no lists", { answer: {} }],
    ["one list", { answer: { people: [] } }],
    ["a list that is none", { answer: { people: "", official: [] } }],
    ["a name for an id", { answer: { people: ["Pat Tamarack"], official: [] } }],
  ])("takes an answer it cannot read for unknown, never for nobody blocked: %s", async (_what, { answer, missing = false }) => {
    const first = await load();
    Object.assign(first.state, { answer, missing });
    first.loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    const kept = await first.loader.loadRoute("messages");
    expect(first.threadOf(kept).posts[2].withheld).toBeTruthy();
    expect(kept.product).toMatchObject({ channelBlocks: { people: [BLOCKED] }, channelBlocksUnknown: false });
    const none = backend({ missing });
    none.state.answer = answer;
    const loader = createMemberSessionLoader(none.client, { id: ME });
    loaders.push(loader);
    const { product } = await loader.loadRoute("messages");
    expect(product).toMatchObject({ channelsDegraded: true, channelBlocks: null, channelBlocksUnknown: true });
    expect(product.spaces[0].threads[0].posts[2].body).toBe(SECRET);
    expect(loader.failuresForResources(["rpc:get_my_channel_blocks"])).toHaveLength(1);
  });

  it("brings everything back when the block ends, and keeps the known blocks when a later read fails", async () => {
    const { state, loader, threadOf } = await load();
    const reread = () => { loader.invalidateResources(["rpc:get_my_channel_blocks"]); return loader.loadRoute("messages"); };
    state.fails = true;
    const kept = await reread();
    expect(threadOf(kept).posts[2].withheld).toBeTruthy();
    expect(kept.product.channelsDegraded).toBe(false);
    expect(threadOf(kept).unreadCount).toBe(2);
    expect(loader.stateForRoute("messages").refreshError).toBe("");
    Object.assign(state, { fails: false, people: [] });
    const back = threadOf(await reread());
    expect(back.posts[2]).toMatchObject({ body: SECRET, author_name: "Pat Tamarack" });
    expect(back.unreadCount).toBe(3);
  });

  it("keeps the confirmed block, and after the unblock too, until a good read, when a stale read finishes and the replacement fails", async () => {
    const { loader, client, state, threadOf } = await load({ people: [] });
    const api = confirmPeerContactReadWrites({
      setBlock: async (id, blocked) => blocked
        ? { id, state: "blocked_by_viewer", blockedId: BLOCKED }
        : { id, state: "open", blockedId: null, unblockedId: BLOCKED },
    }, { userId: ME, getLoader: () => loader, isCurrent: () => true });
    const rpc = client.rpc;
    const started = Promise.withResolvers();
    const stale = Promise.withResolvers();
    client.rpc = (name, ...args) => {
      if (name !== "get_my_channel_blocks") return rpc(name, ...args);
      started.resolve();
      return stale.promise;
    };
    loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    const pending = loader.loadRoute("messages");
    await started.promise;
    client.rpc = rpc;
    state.fails = true;
    await api.setBlock("peer-1", true);
    stale.resolve({ data: { people: [], official: [] }, error: null });
    const held = threadOf(await pending);
    expect(held.posts[2]).toMatchObject({ body: "", author_name: null });
    expect(held.unreadCount).toBe(2);
    // #16797: the answer to Unblock shows nothing; the next good read does.
    await api.setBlock("peer-1", false);
    expect(threadOf(await loader.loadRoute("messages")).posts[2].body).toBe("");
    state.fails = false;
    loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    expect(threadOf(await loader.loadRoute("messages")).posts[2].body).toBe(SECRET);
  });

  it.each(["chapter", "elsewhere"])("confirms a first block with a late answer while viewing %s", async (current) => {
    const rows = [
      post("legacy", BLOCKED, 10, { written_in_office: null }),
      post("private", BLOCKED, 11, { author_role: "steward" }),
      post("notice", BLOCKED, 12, { written_in_office: true }),
    ];
    const { loader, state, threadOf } = await load({ people: [], rows });
    let chapterId = "chapter";
    const reply = Promise.withResolvers();
    const api = confirmPeerContactReadWrites({ setBlock: () => reply.promise }, {
      userId: ME, getLoader: () => loader, isCurrent: () => true, getData: () => ({ member: { id: ME, chapterId } }),
    });
    const pending = api.setBlock("peer-1", true);
    chapterId = current;
    state.fails = true;
    reply.resolve({ id: "peer-1", blockedOfficialId: BLOCKED, chapterId: "chapter" });
    await pending;
    const held = threadOf(await loader.loadRoute("messages"));
    expect(held.posts.map(row => Boolean(row.withheld))).toEqual([current !== "chapter", true, false]);
  });

  it.each([
    [true, "chapter", true], [false, "chapter", false], [true, "elsewhere", false], [true, null, false],
  ])("keeps the server's office decision through a failed refresh (officer: %s, chapter: %s)", async (blockedOfficial, chapterId, keepLegacy) => {
    const rows = [
      post("legacy", BLOCKED, 10, { written_in_office: null }),
      post("private", BLOCKED, 11, { author_role: "steward", written_in_office: false }),
      post("notice", BLOCKED, 12, { written_in_office: true }),
      post("other", OFFICER, 13, { written_in_office: null }),
    ];
    const { loader, state, threadOf } = await load({ rows, people: [OFFICER], official: [OFFICER] });
    const api = confirmPeerContactReadWrites({
      setBlock: async (id, blocked) => blocked
        ? { id, state: "blocked_by_viewer", [blockedOfficial ? "blockedOfficialId" : "blockedId"]: BLOCKED, chapterId }
        : { id, state: "open", blockedId: null, unblockedId: BLOCKED },
    }, { userId: ME, getLoader: () => loader, isCurrent: () => true });
    const read = async () => threadOf(await loader.loadRoute("messages"));
    const visible = thread => thread.posts.filter(row => !row.withheld).map(row => row.id);
    state.fails = true;
    await api.setBlock("peer-1", true);
    const held = await read();
    expect(visible(held)).toEqual(keepLegacy ? ["legacy", "notice", "other"] : ["notice", "other"]);
    expect(held.unreadCount).toBe(keepLegacy ? 3 : 2);
    await api.setBlock("peer-1", false);
    expect(visible(await read())).toEqual(visible(held));
    state.fails = false;
    loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    expect(visible(await read())).toEqual(["legacy", "private", "notice", "other"]);
    // A later successful read after a role change supersedes the acknowledgement.
    Object.assign(state, { fails: false, people: [OFFICER, BLOCKED], official: [OFFICER] });
    loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    expect(visible(await read())).toEqual(["notice", "other"]);
  });

  // #16465: what is on screen follows the confirmed write, before any read answers.
  function screenOf(loaded) {
    const shown = { data: loaded.data };
    const api = confirmPeerContactReadWrites({ setBlock: async (id, blocked) => blocked
      ? { id, blockedId: BLOCKED, chapterId: "chapter" } : { id, unblockedId: BLOCKED } }, {
      userId: ME, getLoader: () => loaded.loader, isCurrent: () => true, getData: () => shown.data,
      setData: (apply) => { shown.data = apply(shown.data); },
    });
    const goodList = async () => { loaded.loader.invalidateResources(["rpc:get_my_channel_blocks"]); shown.data = await loaded.loader.loadRoute("messages"); };
    return { shown, api, goodList, thread: () => loaded.threadOf(shown.data) };
  }
  it("hides the loaded posts, their count and the words at the confirmed write, and restores them with the next good list, not at the unblock", async () => {
    const { shown, api, thread, goodList } = screenOf(await load({ people: [] }));
    expect(thread().unreadCount).toBe(3);
    await api.setBlock("peer-1", true);
    expect(JSON.stringify({ ...thread(), posts: thread().posts.map(({ withheld, ...row }) => row) })).not.toContain(SECRET);
    expect(thread().posts.map((row) => Boolean(row.withheld))).toEqual([false, false, true]);
    expect(thread().unreadCount).toBe(2);
    await api.setBlock("peer-1", true);
    expect(thread().unreadCount).toBe(2);
    await api.setBlock("peer-1", false);
    expect(thread()).toMatchObject({ unreadCount: 2, posts: [{}, {}, { body: "", author_name: null }] });
    await goodList();
    expect(thread()).toMatchObject({ unreadCount: 3, posts: [{}, {}, { body: SECRET, author_name: "Pat Tamarack" }] });
    expect(shown.data.product.channelBlocks.people).toEqual([]);
  });
  it("brings no unread mark back for posts the reader has read meanwhile", async () => {
    const { shown, api, thread } = screenOf(await load({ people: [] }));
    await api.setBlock("peer-1", true);
    shown.data = confirmedSpaceReadProjection("space-1", "2026-12-24T15:00:00.000Z")(shown.data);
    shown.data = channelBlocksProjection({ people: [], official: [], chapterId: "chapter" })(shown.data);
    expect(thread().unreadCount).toBe(0);
    expect(thread().posts[2].body).toBe(SECRET);
  });
  it("moves the count of older unread posts too, and never below what others wrote", async () => {
    const loaded = await load({ people: [] });
    const { shown, api, thread } = screenOf(loaded);
    const fact = (key, author, office = false) => ({ id: key, author_id: author, written_in_office: office, created_at: "2026-12-01T10:00:00.000Z" });
    const older = [fact("o1", BLOCKED), fact("o2", BLOCKED, true), fact("o3", NAMESAKE)];
    shown.data = { ...shown.data, product: { ...shown.data.product, unreadThreads: [
      { id: "thread-9", space_id: "space-1", posts: [], unreadCount: 3, olderUnread: older, latestUnreadPost: { ...older[0], body: SECRET } }] } };
    await api.setBlock("peer-1", true);
    expect(shown.data.product.unreadThreads[0]).toMatchObject({ unreadCount: 2, latestUnreadPost: { body: "", author_name: null, withheld: { body: SECRET } } });
    expect(thread().unreadCount).toBe(2);
    await api.setBlock("peer-1", false);
    expect(shown.data.product.unreadThreads[0]).toMatchObject({ unreadCount: 2, latestUnreadPost: { body: "" } });
    shown.data = channelBlocksProjection({ people: [], official: [], chapterId: "chapter" })(shown.data);
    expect(shown.data.product.unreadThreads[0]).toMatchObject({ unreadCount: 3, latestUnreadPost: { body: SECRET } });
    expect(shown.data.product.unreadThreads[0].latestUnreadPost).not.toHaveProperty("withheld");
  });
  it("reads older posts of somebody already blocked for the day the block ends, and counts none of them", async () => {
    const { client } = backend();
    const read = (people) => loadChannelUnreadOutsideWindow(client, [{ id: "thread-1", space_id: "space-1" }], [{ id: "space-1", archived_at: null }],
      () => null, ME, { createdAt: "2026-12-25T00:00:00.000Z", id: "z" }, { blocks: { people, official: [] } });
    const blocked = (await read([BLOCKED])).byThread.get("thread-1");
    expect(blocked).toMatchObject({ count: 2, post: { id: "p2" } });
    expect(blocked.facts.map((fact) => [fact.id, Boolean(fact.withheld)]).sort()).toEqual([["p1", false], ["p2", false], ["p3", true]]);
    expect(JSON.stringify(blocked.facts)).not.toContain(SECRET);
    expect((await read([])).byThread.get("thread-1").count).toBe(3);
  });
  it.each([true, null])("keeps the unread mark on an official post selected before the list arrived (office: %s)", async (inOffice) => {
    const row = post("notice", BLOCKED, 12, { written_in_office: inOffice });
    const loaded = await load({ fails: true, rows: [row] });
    // Like PostgREST, return only the requested fields.
    const client = { from: () => {
      let columns;
      const query = new Proxy({}, { get: (_, key) => key === "then"
        ? resolve => resolve({ data: [Object.fromEntries(Object.entries(row).filter(([name]) => columns.includes(name)))] })
        : arg => { if (key === "select") columns = arg.split(","); return query; } });
      return query;
    } };
    const target = await loadChannelUnreadTarget(client, "space-1", ME);
    const read = confirmedSpaceReadProjection("space-1", "2026-12-24T15:00:00.000Z")(loaded.data);
    const known = channelBlocksProjection({ people: [BLOCKED], official: inOffice ? [] : [BLOCKED], chapterId: "chapter" })(read);
    expect(loaded.threadOf(confirmedSpaceUnreadProjection("space-1", "thread-1", target)(known)).unreadCount).toBe(1);
  });

  it("puts no mark on a quiet line when Mark as unread is answered after the block", async () => {
    const loaded = await load({ people: [], rows: [post("p3", BLOCKED, 12, { body: SECRET })] });
    const { shown, api, thread } = screenOf(loaded);
    const target = await loadChannelUnreadTarget(loaded.client, "space-1", ME);
    const late = confirmedSpaceUnreadProjection("space-1", "thread-1", target);
    shown.data = confirmedSpaceReadProjection("space-1", "2026-12-24T15:00:00.000Z")(shown.data);
    expect(loaded.threadOf(late(shown.data)).unreadCount).toBe(1);
    await api.setBlock("peer-1", true);
    expect(loaded.threadOf(late(shown.data)).unreadCount).toBe(0);
    // Marked first, blocked after: the mark goes with the post.
    shown.data = channelBlocksProjection({ people: [], official: [], chapterId: "chapter" })(shown.data);
    shown.data = late(shown.data);
    expect(thread().unreadCount).toBe(1);
    await api.setBlock("peer-1", true);
    expect(thread().unreadCount).toBe(0);
  });
  it.each([[{}], [{ blockedId: null }], [{ blockedId: "Pat Tamarack" }]])("changes no channel on screen when the answer names nobody (%j)", async (answer) => {
    const loaded = await load({ people: [] });
    const shown = { data: loaded.data };
    const api = confirmPeerContactReadWrites({ setBlock: async (id) => ({ id, state: "blocked_by_viewer", ...answer }) }, {
      userId: ME, getLoader: () => loaded.loader, isCurrent: () => true, getData: () => shown.data,
      setData: (apply) => { shown.data = apply(shown.data); } });
    await api.setBlock("peer-1", true);
    expect(shown.data.product).toBe(loaded.data.product);
  });
  it("repeats no words of a channel post in the reminder and saved lists", async () => {
    const { data } = await load({ people: [], marks: true });
    expect(data.messageReminders).toMatchObject([{ available: true, preview: "", targetId: "thread-1" }]);
    expect(data.savedMessages).toMatchObject([{ available: true, preview: "", targetId: "thread-1" }]);
  });

  it("respects the post's own chapter stamp over the committee member label in both client and query", async () => {
    const rows = [post("old", BLOCKED, 10, { author_role: "steward", written_in_office: null }),
      post("new", BLOCKED, 11, { author_role: "steward", written_in_office: false })];
    const { data, thread, client } = await load({ rows, official: [BLOCKED] });
    expect(thread.posts.map(row => Boolean(row.withheld))).toEqual([false, true]);
    expect((await loadChannelUnreadTarget(client, "space-1", ME, data.product.channelBlocks)).id).toBe("old");
  });

  // #16797: the same session after a change of chapter. The block is the person's, not the chapter's.
  it("takes a late confirmed block over into the chapter opened meanwhile", async () => {
    let { loader } = await load({ people: [] });
    const reply = Promise.withResolvers();
    const api = confirmPeerContactReadWrites({ setBlock: () => reply.promise }, { userId: ME, getLoader: () => loader, isCurrent: () => true });
    const pending = api.setBlock("peer-1", true);
    const next = await load({ people: [] });
    loader = next.loader;
    next.state.fails = true;
    reply.resolve({ id: "peer-1", state: "blocked_by_viewer", blockedId: BLOCKED });
    await pending;
    loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    expect(next.threadOf(await loader.loadRoute("messages")).posts[2]).toMatchObject({ body: "", author_name: null });
  });

  it("keeps the new chapter's office determination when an old chapter confirms a block", async () => {
    let { loader } = await load({ people: [] });
    const reply = Promise.withResolvers();
    const api = confirmPeerContactReadWrites({ setBlock: () => reply.promise }, { userId: ME, getLoader: () => loader, isCurrent: () => true });
    const pending = api.setBlock("peer-1", true);
    const rows = [post("legacy", BLOCKED, 10, { written_in_office: null }), post("personal", BLOCKED, 11)];
    const next = await load({ rows, official: [BLOCKED] });
    loader = next.loader;
    next.state.fails = true;
    reply.resolve({ id: "peer-1", state: "blocked_by_viewer", blockedId: BLOCKED, chapterId: "previous" });
    await pending;
    const refreshed = await loader.loadRoute("messages");
    expect(next.threadOf(refreshed).posts.map((row) => row.body)).toEqual(["Post legacy", ""]);
  });

  // The new chapter's list is read while the page still shows the chapter before it.
  it.each([["in the same session", false], ["in the session of the new campaign", true]])("keeps the office read in the new chapter while the page still names the old one (%s)", async (_where, replaced) => {
    const rows = [post("legacy", BLOCKED, 10, { written_in_office: null }), post("personal", BLOCKED, 11)];
    let page = await load({ rows, people: [] });
    const reply = Promise.withResolvers();
    const api = confirmPeerContactReadWrites({ setBlock: () => reply.promise }, { userId: ME, getLoader: () => page.loader, isCurrent: () => true,
      getData: () => ({ member: { id: ME, chapterId: "previous" } }) });
    const pending = api.setBlock("peer-1", true);
    if (replaced) page = await load({ rows, official: [BLOCKED] });
    else {
      Object.assign(page.state, { people: [BLOCKED], official: [BLOCKED] });
      page.loader.invalidateResources(["rpc:get_my_channel_blocks"]);
      await page.loader.loadRoute("messages");
    }
    page.state.fails = true;
    reply.resolve({ id: "peer-1", state: "blocked_by_viewer", blockedId: BLOCKED, chapterId: "previous" });
    await pending;
    const refreshed = await page.loader.loadRoute("messages");
    expect(page.threadOf(refreshed).posts.map((row) => row.body)).toEqual(["Post legacy", ""]);
    expect(refreshed.product).toMatchObject({ channelBlocks: { chapterId: "chapter", official: [BLOCKED] }, channelBlocksUnknown: false });
  });

  // A damaged list still names people: they are added, and it says nothing else.
  describe.each([
    ["without the list of offices", { people: [BLOCKED], chapterId: "chapter" }],
    ["with one broken id", { people: [BLOCKED, "broken"], official: [BLOCKED], chapterId: "chapter" }],
  ])("a damaged list of blocked people (%s)", (_what, damaged) => {
    const rows = [post("p1", NAMESAKE, 10), post("p2", OFFICER, 11, { written_in_office: null }), post("p3", BLOCKED, 12, { body: SECRET })];
    const again = async ({ loader, threadOf }) => {
      loader.invalidateResources(["rpc:get_my_channel_blocks"]);
      const data = await loader.loadRoute("messages");
      return { shown: threadOf(data).posts.map((row) => row.body), blocks: data.product.channelBlocks, unknown: data.product.channelBlocksUnknown };
    };

    it("adds the people it names to those known, takes nobody off and gives no office", async () => {
      const page = await load({ rows, people: [NAMESAKE, OFFICER], official: [OFFICER] });
      const known = page.loader.known("rpc:get_my_channel_blocks");
      page.state.answer = damaged;
      const added = { shown: ["", "Post p2", ""], blocks: { people: [NAMESAKE, OFFICER, BLOCKED], official: [OFFICER] }, unknown: true };
      expect(await again(page)).toMatchObject(added);
      expect(page.loader.known("rpc:get_my_channel_blocks")).toMatchObject({ answers: known.answers, failed: true });
      // A read that fails altogether, and a damaged one that names nobody, keep them too.
      page.state.answer = { people: ["broken"], official: [] };
      expect(await again(page)).toMatchObject(added);
      Object.assign(page.state, { answer: undefined, fails: true });
      expect(await again(page)).toMatchObject(added);
      // Only a whole list takes somebody off.
      Object.assign(page.state, { fails: false, people: [], official: [] });
      expect(await again(page)).toMatchObject({ shown: ["Post p1", "Post p2", SECRET], unknown: false });
    });

    it("says nothing new when it names only people already known", async () => {
      const page = await load({ rows, people: [BLOCKED] });
      page.state.answer = damaged;
      expect(await again(page)).toMatchObject({ shown: ["Post p1", "Post p2", ""], unknown: false });
    });

    it.each(["en", "es"])("hides them also when no list was ever read, and says that the list is not known (%s)", async (lang) => {
      const answer = backend({ rows });
      answer.state.answer = damaged;
      const loader = createMemberSessionLoader(answer.client, { id: ME });
      loaders.push(loader);
      const data = await loader.loadRoute("messages");
      expect(data.product).toMatchObject({ channelBlocks: { people: [BLOCKED], official: [] }, channelBlocksUnknown: true });
      const dialog = await openThread(lang, data);
      expect(dialog).not.toHaveTextContent(SECRET);
      expect(dialog).toHaveTextContent("Post p1");
      expect(dialog).toHaveTextContent(translate(lang, "channelBlocks.unknown"));
    });

    it("ignores one that a newer question has replaced", async () => {
      const page = await load({ rows, people: [] });
      const old = Promise.withResolvers();
      page.state.next = [old.promise];
      page.loader.invalidateResources(["rpc:get_my_channel_blocks"]);
      const first = page.loader.loadRoute("messages");
      const now = again(page);
      old.resolve({ data: damaged, error: null });
      await first;
      expect(await now).toMatchObject({ shown: ["Post p1", "Post p2", SECRET], unknown: false });
    });
  });

  it("completes the people of a damaged list with a whole one that comes late", async () => {
    const page = await load({ people: [] });
    page.loader.confirmRows("rpc:get_my_channel_blocks", () => ({ people: [BLOCKED], official: [], partial: true }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const late = Promise.withResolvers();
      page.state.wait = late.promise;
      const loading = page.loader.loadRoute("messages");
      await vi.advanceTimersByTimeAsync(3_000);
      await loading;
      late.resolve({ data: { people: [NAMESAKE], official: [], chapterId: "chapter" }, error: null });
      await vi.advanceTimersByTimeAsync(10);
      expect(page.loader.known("rpc:get_my_channel_blocks").data).toEqual({ people: [NAMESAKE], official: [], chapterId: "chapter" });
    } finally { vi.useRealTimers(); }
  });

  it.each([
    [true, "blockedId"], [false, "blockedId"], [false, "blockedOfficialId"],
  ])("keeps the new chapter's office evidence on a delayed Block (known here: %s, old answer: %s)", async (known, field) => {
    const first = await load({ people: [NAMESAKE] });
    let loader = first.loader;
    let shown = { member: { id: ME, chapterId: "other" } };
    const reply = Promise.withResolvers();
    const api = confirmPeerContactReadWrites({ setBlock: () => reply.promise }, {
      userId: ME, getLoader: () => loader, getData: () => shown, setData: apply => { shown = apply(shown); }, isCurrent: () => true,
    });
    const pending = api.setBlock("peer-1", true);
    first.loader.dispose();
    const second = await load({
      people: known ? [NAMESAKE, BLOCKED] : [NAMESAKE], official: known ? [BLOCKED] : [],
      rows: [post("notice", BLOCKED, 12, { written_in_office: null }), post("hidden", NAMESAKE, 13)],
    });
    loader = second.loader;
    shown = second.data;
    const counts = data => knownMemberInboxUnreadItems(data).filter(item => item.type === "channel").map(item => item.unread);
    expect(counts(shown)).toEqual([1]);
    second.state.fails = true;
    reply.resolve({ id: "peer-1", state: "blocked_by_viewer", [field]: BLOCKED, chapterId: "other" });
    await pending;
    for (const data of [shown, await loader.loadRoute("messages")]) {
      expect(counts(data)).toEqual(known ? [1] : []);
      expect(data.product.channelBlocksUnknown).toBe(!known);
      expect(second.threadOf(data).posts.map(row => Boolean(row.withheld))).toEqual([!known, true]);
    }
    Object.assign(second.state, { fails: false, people: [NAMESAKE, BLOCKED], official: [BLOCKED] });
    loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    const recovered = await loader.loadRoute("messages");
    expect(counts(recovered)).toEqual([1]);
    expect(recovered.product.channelBlocksUnknown).toBe(false);
  });

  // #17337: Messages could not read the list and knows none. Home does not ask for it.
  it("keeps saying on Home that no list is known, until a good one comes", async () => {
    const { state, loader, data } = await load({ fails: true });
    const flags = (value) => [value.product.channelBlocksUnknown, Boolean(value.product.channelsDegraded)];
    expect(flags(data)).toEqual([true, true]);
    expect(flags(await loader.loadRoute("today"))).toEqual([true, true]);
    loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    expect(flags(await loader.loadRoute("today"))).toEqual([true, true]);
    expect(state.asks).toBe(1);
    state.fails = false;
    expect(flags(await loader.loadRoute("messages"))).toEqual([false, false]);
    expect(flags(await loader.loadRoute("today"))).toEqual([false, false]);
  });

  it("never carries a late acknowledgement to a replacement session", async () => {
    const first = await load({ people: [] });
    let { loader } = first;
    const reply = Promise.withResolvers();
    const api = confirmPeerContactReadWrites({ setBlock: () => reply.promise }, {
      userId: ME, getLoader: () => loader, isCurrent: () => loader === first.loader,
    });
    const pending = api.setBlock("peer-1", true);
    const replacement = await load({ people: [] });
    loader = replacement.loader;
    replacement.state.fails = true;
    reply.resolve({ id: "peer-1", state: "blocked_by_viewer", blockedId: BLOCKED });
    await pending;
    loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    expect(replacement.threadOf(await loader.loadRoute("messages")).posts[2].body).toBe(SECRET);
  });

  it("finds a visible unread target beyond 500 hidden posts with the same timestamp", async () => {
    const people = Array.from({ length: 101 }, (_, n) => `00000000-0000-4000-8000-${String(n + 2).padStart(12, "0")}`);
    const rows = Array.from({ length: 500 }, (_, n) => post(`p${n}`, BLOCKED, 12));
    rows.push(post("first", null, 12));
    const { client } = backend({ rows });
    expect(await loadChannelUnreadTarget(client, "space-1", ME, { people, official: [], chapterId: "chapter" })).toMatchObject({ id: "first" });
  });

  it("marks the newest post the reader can see as unread", async () => {
    const { client, state } = backend();
    const newest = async (people) => (await loadChannelUnreadTarget(client, "space-1", ME, people && { people, official: [], chapterId: "chapter" })).id;
    expect(await newest([BLOCKED])).toBe("p2");
    expect(await newest([])).toBe("p3");
    // No list is known: as before there was one.
    expect(await newest(null)).toBe("p3");
    // More blocked people than a request line holds: the page is sorted out here.
    expect(await newest([BLOCKED, ...Array.from({ length: 120 }, (_unused, n) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`)])).toBe("p2");
    expect(state.asks).toBe(0);
  });

  it("brings an earlier page and a linked thread as written, without asking, for the page's one list to put away", async () => {
    const list = { people: [BLOCKED], official: [], chapterId: "chapter" };
    const { client, state } = backend();
    const page = await loadEarlierChannelPosts(client, { threadId: "thread-1", before: { createdAt: "2026-12-24T15:00:00.000Z", id: "z" }, userId: ME });
    expect(followChannelBlocks(page.posts, list).map((row) => row.body)).toEqual(["Post p1", "Notice of the officer", ""]);
    // A link names its thread and its post by their ids.
    const linked = backend({ rows: [post("p1", NAMESAKE, 10), post(id(9), BLOCKED, 12, { body: SECRET })].map((row) => ({ ...row, thread_id: id(8) })), threadId: id(8) });
    const landing = await loadChannelThreadLanding(linked.client, { threadId: id(8), postId: id(9) }, { userId: ME, context: async () => ({ available: true }) });
    expect(landing.thread.posts).toHaveLength(2);
    expect(followChannelBlocks([landing.post], list)[0]).toMatchObject({ id: id(9), body: "", withheld: { body: SECRET } });
    expect([state.asks, linked.state.asks]).toEqual([0, 0]);
  });
});

describe.each([
  ["en", "You blocked this person. Show post", "You blocked this person. Hide post"],
  ["es", "Bloqueaste a esta persona. Mostrar publicación", "Bloqueaste a esta persona. Ocultar publicación"],
])("what the reader sees (%s)", (lang, show, hide) => {
  it("reads one quiet line without a name in the thread, opens that post, and puts it away again", async () => {
    const { data } = await load();
    const dialog = await openThread(lang, data);
    const words = lang === "es" ? "Palabras de la persona bloqueada" : SECRET;
    const line = within(dialog).getByRole("button", { name: show });
    expect(line.closest("article")).toHaveTextContent(new RegExp(`^${show}$`));
    expect(dialog).toHaveTextContent("Notice of the officer");
    line.focus();
    fireEvent.click(line);
    expect(within(dialog).getByRole("button", { name: hide })).toHaveFocus();
    expect(dialog).toHaveTextContent(words);
    fireEvent.click(within(dialog).getByRole("button", { name: hide }));
    expect(dialog).not.toHaveTextContent(words);
    expect(within(dialog).getByRole("button", { name: show })).toHaveAttribute("aria-expanded", "false");
  });

  // Nothing is known yet, so nothing can be put away: the page must not look as if nobody were blocked.
  it("says that the blocked people could not be read, in Messages and in the thread, and only then", async () => {
    const words = lang === "es" ? "No pudimos leer tu lista de personas bloqueadas, así que puede verse alguna publicación suya."
      : "We could not read your list of blocked people, so a post by one of them may show.";
    for (const [options, said] of [[{ fails: true }, true], [{}, false], [{ missing: true }, true]]) {
      const { data } = await load(options);
      render(wrap(lang, <MessagesView desktop data={data} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} />));
      expect(screen.queryByText(words) !== null).toBe(said);
      cleanup();
      const dialog = await openThread(lang, data);
      expect(within(dialog).queryByText(words) !== null).toBe(said);
      cleanup();
    }
  });

  // The dialog applies the rule again to rows from an earlier page or a link.
  it.each([
    ["written outside the office by today's officer", false, [BLOCKED], true],
    ["written in office by somebody who left it", true, [], false],
  ])("keeps the post's own office mark for an earlier page and a linked post: %s", async (_what, office, official, hidden) => {
    const rows = [post("p1", NAMESAKE, 10), post("old", BLOCKED, 11, { body: SECRET, written_in_office: office })];
    const { data, client } = await load({ rows, official });
    const page = await loadEarlierChannelPosts(client, { threadId: "thread-1", before: { createdAt: "2026-12-24T15:00:00.000Z", id: "z" }, userId: ME });
    expect(Boolean(followChannelBlocks(page.posts, data.product.channelBlocks)[1].withheld)).toBe(hidden);
    // The loaded window holds neither post: both come from the page.
    data.product.spaces[0].threads[0].posts = [];
    data.product.spaces[0].threads[0].earlierCursor = { createdAt: "2026-12-24T15:00:00.000Z", id: "z" };
    const dialog = await openThread(lang, data, { loadEarlierChannelPosts: vi.fn().mockResolvedValue(page) });
    fireEvent.click(within(dialog).getByRole("button", { name: translate(lang, "threadHistory.showEarlier") }));
    await within(dialog).findByText("Post p1");
    expect(within(dialog).queryByRole("button", { name: show }) !== null).toBe(hidden);
    expect(dialog.textContent.includes(SECRET)).toBe(!hidden);
  });

  it("shows a removed post of the blocked person as removed, with no name, no words and nothing to open", async () => {
    const gone = { removed_at: "2026-12-24T15:00:00.000Z", body: "This post was removed.", body_es: "Esta publicación fue eliminada." };
    const sentence = lang === "es" ? "Esta publicación fue eliminada" : "This post was removed";
    const { data } = await load({ rows: [post("p1", NAMESAKE, 10), post("p3", BLOCKED, 12, gone)] });
    const dialog = await openThread(lang, data);
    const row = (await within(dialog).findByText(new RegExp(sentence))).closest("article");
    expect(row).not.toHaveTextContent("Pat Tamarack");
    expect(within(dialog).queryByRole("button", { name: show })).toBeNull();
    cleanup();
    const quiet = { id: "root-1", author_name: "Pat Tamarack", created_at: "2026-12-24T14:12:00Z", hidden: true, ...gone };
    const client = { rpc: vi.fn(async (name) => ({ data: name === "get_my_reply_thread_page" ? { parent: quiet, replies: [{ ...quiet, id: "reply-1" }], hasMore: false } : null })) };
    render(wrap(lang, <ChannelReplyReader client={client} rootId="root-1" channelId="space-1" title="Safety" onClose={vi.fn()} />));
    expect(await screen.findAllByText(new RegExp(sentence))).toHaveLength(2);
    expect(screen.queryByRole("button", { name: show })).toBeNull();
    expect(document.body).not.toHaveTextContent("Pat Tamarack");
  });

  it("previews the newest post the reader can see in the Messages list", async () => {
    const { data } = await load();
    render(wrap(lang, <MessagesView desktop data={data} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} />));
    expect(await screen.findAllByText("Notice of the officer")).not.toHaveLength(0);
    expect(document.body).not.toHaveTextContent(/Words of the blocked|Palabras de la persona/);
  });

  it("says before the block what happens in channels, only where the server does it, and reads the blocks again after it", async () => {
    const conversation = { id: "peer-1", peerId: BLOCKED, peerName: "Pat Tamarack", state: "open", messages: [], updatedAt: "2026-12-24T14:00:00Z", unreadCount: 0 };
    const sentence = translate(lang, "inbox.peerBlockConfirmChannels");
    const api = { list: vi.fn().mockResolvedValue({ available: true, canRequest: false, requests: [], conversations: [conversation] }), setBlock: vi.fn().mockResolvedValue({ id: "peer-1", state: "blocked_by_viewer" }), send: vi.fn(), markRead: vi.fn().mockResolvedValue({}) };
    const onBlockChange = vi.fn();
    const open = async (missing) => {
      const { data } = await load({ missing });
      render(wrap(lang, <MessagesView desktop data={{ ...data, peerContact: { available: true, canRequest: false, requests: [], conversations: [conversation] } }} peerContactApi={api} onBlockChange={onBlockChange} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} focus={{ peerConversationId: "peer-1", nonce: 1 }} />));
      fireEvent.click((await screen.findAllByRole("button", { name: /Pat Tamarack/ }))[0]);
      fireEvent.click(await screen.findByRole("button", { name: translate(lang, "inbox.peerBlock", { name: "Pat Tamarack" }) }));
    };
    await open(true);
    expect(screen.queryByText(sentence)).toBeNull();
    cleanup();
    await open(false);
    expect(screen.getByText(sentence)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: translate(lang, "inbox.peerBlockYes") })); });
    expect(api.setBlock).toHaveBeenCalledWith("peer-1", true);
    expect(onBlockChange).toHaveBeenCalledTimes(1);
  });

  // #16797: the page and the session as App joins them, with two private chats.
  // `lists` are the answers to the page's own reads, `writes` those to Block and Unblock.
  async function privateChats(state, { lists, writes }) {
    const loaded = await load({ people: state === "open" ? [] : [BLOCKED] });
    const row = (over) => ({ id: "peer-1", peerName: "Pat Tamarack", peerInitials: "PT", state, messages: [], updatedAt: "2026-12-24T14:00:00Z", unreadCount: 0, ...over });
    const workspace = (over) => ({ available: true, canRequest: false, code: "", incoming: [], outgoing: [], conversations: [row(over), row({ id: "peer-2", peerName: "Rio Tamarack", peerInitials: "RT", state: "open" })] });
    const rpc = loaded.client.rpc;
    let failing = false;
    loaded.client.rpc = async (name, ...args) => name !== "list_reward_peer_contact" ? rpc(name, ...args)
      : failing ? { data: null, error: { code: "PGRST000", message: "unavailable" }, status: 500 } : { data: workspace(), error: null };
    loaded.loader.invalidateResources(["rpc:list_reward_peer_contact"]);
    const shown = { data: await loaded.loader.loadRoute("messages") };
    let view = null;
    const list = vi.fn();
    for (const answer of lists) list.mockImplementationOnce(async () => typeof answer === "function" ? answer(workspace) : answer);
    const setBlock = vi.fn();
    for (const answer of writes) setBlock.mockImplementationOnce(async () => { failing = true; loaded.state.fails = true; if (answer instanceof Error) throw answer; return answer; });
    const api = confirmPeerContactReadWrites({ list, setBlock, send: vi.fn() }, { userId: ME, getLoader: () => loaded.loader, isCurrent: () => true, getData: () => shown.data,
      setData: (apply) => { shown.data = apply(shown.data); view?.rerender(page()); } });
    const page = () => wrap(lang, <MessagesView desktop data={shown.data} peerContactApi={api} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} />);
    view = render(page());
    const open = async (name) => fireEvent.click((await screen.findAllByRole("button", { name }))[0]);
    const press = (key, values) => act(async () => { fireEvent.click(screen.getByRole("button", { name: translate(lang, key, values) })); });
    // The next live event: the session is read again, and its own read of the chats fails.
    const event = () => act(async () => { shown.data = await loaded.loader.loadRoute("messages"); view.rerender(page()); });
    const chatNow = () => shown.data.peerContact.conversations.find((item) => item.id === "peer-1");
    const channel = () => JSON.stringify({ ...loaded.threadOf(shown.data), posts: loaded.threadOf(shown.data).posts.map(({ withheld, ...rest }) => rest) });
    return { workspace, open, press, event, chatNow, channel, setBlock };
  }
  const composer = () => screen.queryByLabelText(translate(lang, "inbox.peerComposer"));

  it("says why a chat is closed after a lost answer to Unblock, also after the next meeting", async () => {
    const page = await privateChats("blocked_by_viewer", { lists: [(workspace) => workspace({ state: "closed", closedReason: "rep_coverage_ended" })], writes: [new TypeError("Failed to fetch")] });
    await page.open(/Pat Tamarack/);
    await page.press("inbox.peerUnblock");
    const why = `${translate(lang, "inbox.peerClosed")} ${translate(lang, "officerContact.repCoverageEnded")}`;
    expect(screen.getByText(why)).toBeInTheDocument();
    await page.event();
    expect(screen.getByText(why)).toBeInTheDocument();
    expect(page.chatNow()).toMatchObject({ state: "closed", closedReason: "rep_coverage_ended" });
    // The end of the block was not confirmed: the channel still puts their words away.
    expect(page.channel()).not.toContain(SECRET);
  });

  // Stored, but the answer never arrived.
  it.each([
    ["Block", true, "stored"], ["Unblock", false, "stored"], ["Block", true, "not stored"], ["Unblock", false, "unreadable"], ["Block", true, "refused"],
  ])("reads the chat and the blocks again when the answer to %s is lost (%s, %s)", async (_name, blocked, server) => {
    const [before, after] = blocked ? ["open", "blocked_by_viewer"] : ["blocked_by_viewer", "open"];
    const row = (state) => ({ id: "peer-1", peerId: BLOCKED, peerName: "Pat Tamarack", peerInitials: "PT", state, messages: [], updatedAt: "2026-12-24T14:00:00Z", unreadCount: 0 });
    const workspace = (state) => ({ available: true, canRequest: false, code: "", incoming: [], outgoing: [], conversations: [row(state)] });
    const list = vi.fn(async () => {
      if (server === "unreadable") throw new TypeError("Failed to fetch");
      return workspace(server === "stored" ? after : before);
    });
    const failure = server === "refused" ? Object.assign(new Error("message unavailable"), { code: "22023", status: 400 }) : new TypeError("Failed to fetch");
    const api = { list, setBlock: vi.fn().mockRejectedValue(failure), confirmBlockState: vi.fn(), send: vi.fn(), markRead: vi.fn().mockResolvedValue({}) };
    const onBlockChange = vi.fn();
    const { data } = await load();
    render(wrap(lang, <MessagesView desktop data={{ ...data, peerContact: workspace(before) }} peerContactApi={api} onBlockChange={onBlockChange} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} focus={{ peerConversationId: "peer-1", nonce: 1 }} />));
    fireEvent.click((await screen.findAllByRole("button", { name: /Pat Tamarack/ }))[0]);
    const words = { block: translate(lang, "inbox.peerBlock", { name: "Pat Tamarack" }), unblock: translate(lang, "inbox.peerUnblock"),
      failed: translate(lang, "inbox.peerBlockError"), unconfirmed: translate(lang, "inbox.peerBlockUnconfirmed") };
    list.mockClear();
    if (blocked) fireEvent.click(await screen.findByRole("button", { name: words.block }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: blocked ? translate(lang, "inbox.peerBlockYes") : words.unblock })); });
    expect(api.setBlock).toHaveBeenCalledTimes(1);
    expect(onBlockChange).toHaveBeenCalledTimes(server === "refused" ? 0 : 1);
    expect(list).toHaveBeenCalledTimes(server === "refused" ? 0 : 1);
    // What the page read is what the session keeps, and nothing when it read nothing.
    expect(api.confirmBlockState.mock.calls).toEqual({ stored: [["peer-1", after, null]], "not stored": [["peer-1", before, null]] }[server] ?? []);
    if (server === "stored") {
      expect(screen.getByRole("button", { name: blocked ? words.unblock : words.block })).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
    } else {
      expect(screen.getByRole("alert")).toHaveTextContent(server === "refused" ? words.failed : words.unconfirmed);
      expect(screen.queryByRole("button", { name: words.unblock }) !== null).toBe(!blocked);
    }
  });

  it("keeps a thread with only a hidden reply and no invented author", async () => {
    const root = { id: "root-1", body: "My question", author_name: "Ada", created_at: "2026-12-24T14:12:00Z" };
    const newestReply = { id: "reply-1", hidden: true, body: "", author_name: "", created_at: "2026-12-24T14:13:00Z" };
    const row = { rootId: root.id, channelId: "space-1", channelName: "Safety", threadId: "thread-1", root,
      people: ["Ada"], newestReply, replyCount: 0, unreadReplies: 0, lastActivityAt: newestReply.created_at };
    const client = { rpc: async () => ({ data: { items: [row], unreadCount: 0, hasMore: false, nextCursor: null } }) };
    const onOpen = vi.fn();
    render(wrap(lang, <ReplyThreadsList client={client} scope="me" onOpen={onOpen} />));
    expect(await screen.findByText(translate(lang, "channelBlocks.blocked"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Safety" }));
    expect(onOpen).toHaveBeenCalledWith(row, false);
  });

  it("keeps the row in Threads and in Later without a name or words, and opens the message in its thread", async () => {
    const quiet = { id: "root-1", body: "", author_name: "", created_at: "2026-12-24T14:12:00Z", hidden: true };
    const seen = { id: "reply-1", body: "A visible reply", author_name: "Kim Tamarack", created_at: "2026-12-24T14:13:00Z" };
    const client = { rpc: vi.fn(async (name) => ({ data: name === "list_my_reply_threads"
      ? { items: [{ rootId: "root-1", channelId: "space-1", channelName: "Safety", threadId: "thread-1", root: quiet, people: ["Kim Tamarack"], newestReply: seen, replyCount: 1, unreadReplies: 0, lastActivityAt: seen.created_at }], unreadCount: 0, hasMore: false, nextCursor: null }
      : name === "get_my_reply_thread_page" ? { parent: { ...quiet, body: SECRET, author_name: "Pat Tamarack" }, replies: [seen], hasMore: false } : null })) };
    const blocked = translate(lang, "channelBlocks.blocked");
    render(wrap(lang, <ReplyThreadsList client={client} scope="me" onOpen={vi.fn()} />));
    expect(await screen.findByText(blocked)).toBeInTheDocument();
    cleanup();
    render(wrap(lang, <ChannelReplyReader client={client} rootId="root-1" channelId="space-1" title="Safety" onClose={vi.fn()} />));
    fireEvent.click(await screen.findByRole("button", { name: show }));
    expect(screen.getByText(new RegExp(SECRET))).toHaveTextContent("Pat Tamarack");
    fireEvent.click(screen.getByRole("button", { name: hide }));
    expect(screen.queryByText(new RegExp(SECRET))).toBeNull();
    cleanup();
    const item = { id: "saved-1", sourceKind: "channel", targetId: "thread-1", messageId: "p3", author: "", place: "Safety", firstLine: "", hidden: true, sentAt: "2026-12-24T14:12:00Z" };
    render(wrap(lang, <LaterList api={{ pollScope: "me", listLater: vi.fn().mockResolvedValue({ items: [item], next: null, counts: { inProgress: 1, archived: 0, completed: 0 } }) }} t={(key, values) => translate(lang, key, values)} lang={lang} formatTime={() => "now"} onOpen={vi.fn()} />));
    expect((await screen.findByText(blocked)).closest("button")).toHaveTextContent(`Safety${blocked}now`);
  });
});

// #16465: another tab or a phone can block or unblock. The page has one list and only the session loader asks for it:
// at the load, after a block made here, and when the reader comes back to the tab. An answer that does not come holds nothing up.
describe("the newest answer", () => {
  const cursor = { createdAt: "2026-12-24T14:15:00.000Z", id: "z" };
  const recent = post("new", NAMESAKE, 20);
  afterEach(() => vi.useRealTimers());

  // The website's own wiring (App.jsx): the loader's data, projected again at every change, and both reads of an open thread.
  async function openPage(lang, { link = false, ...options } = {}) {
    const rows = link ? posts().map((row) => ({ ...row, thread_id: id(8), id: row.id === "p3" ? id(9) : row.id })) : [recent, ...posts()];
    const loaded = await load({ rows, threadId: link ? id(8) : "thread-1", ...options }, "hub");
    const seen = { data: loaded.data, frames: [] };
    const operation = { run: (work) => work(), wait: (promise) => promise };
    function Page() {
      const [data, setData] = useState(loaded.data);
      seen.data = data;
      useEffect(() => loaded.loader.subscribe(() => {
        void loaded.loader.loadRoute("hub").then((next) => { if (next) setData(next); });
      }), []);
      const thread = data.product.spaces[0].threads[0];
      // The loaded window ends above the older posts; Show earlier or a link brings them.
      const windowed = { ...data, product: { documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [], ...data.product,
        spaces: [{ ...data.product.spaces[0], threads: [{ ...thread, posts: thread.posts.filter((row) => row.id === (link ? "p1" : "new")), earlierCursor: link ? null : cursor }] }] } };
      seen.api = { ...channelHistoryApi(loaded.client, operation, ME),
        loadChannelLanding: (ref) => loadChannelThreadLanding(loaded.client, ref, { userId: ME, context: async () => ({ available: true }) }) };
      return <ProductHubView data={{ ...hub, ...windowed, member: { ...data.member, id: ME, initials: "AM", fullName: "Ada Member" } }}
        onSendPost={vi.fn()} onCreateTask={vi.fn()} onCreateSpace={vi.fn()} onCreateThread={vi.fn()}
        messagingApi={{ toggleReaction: vi.fn(), toggleSaved: vi.fn(), remind: vi.fn(), ...seen.api }} />;
    }
    window.history.replaceState({}, "", "/m/organize?thread=" + (link ? id(8) : "thread-1") + (link ? `&post=${id(9)}` : ""));
    render(wrap(lang, <Page />));
    const dialog = await screen.findByRole("dialog", { name: "Loading dock" });
    // What App.jsx does when the reader comes back to the tab (tests/member-session-continuations.test.jsx).
    const back = () => act(async () => { loaded.loader.invalidateResources(["rpc:get_my_channel_blocks"]); });
    return { ...loaded, dialog, seen, back };
  }
  const showEarlier = (dialog, lang) => fireEvent.click(within(dialog).getByRole("button", { name: translate(lang, "threadHistory.showEarlier") }));
  const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 60); }); });

  it.each(["en", "es"])("puts away the earlier posts of somebody blocked in another tab, and they stay away (%s)", async (lang) => {
    const { state, dialog, seen, back } = await openPage(lang, { people: [] });
    const words = lang === "es" ? "Palabras de la persona bloqueada" : SECRET;
    const watch = new MutationObserver(() => { if (dialog.textContent.includes(words)) seen.frames.push("shown"); });
    watch.observe(dialog, { childList: true, subtree: true, characterData: true });
    state.people = [BLOCKED];
    await back();
    showEarlier(dialog, lang);
    expect(await within(dialog).findByRole("button", { name: `${translate(lang, "channelBlocks.blocked")} ${translate(lang, "channelBlocks.show")}` })).toBeInTheDocument();
    await settle();
    watch.disconnect();
    expect(dialog).not.toHaveTextContent(words);
    expect(seen.frames).toEqual([]);
    expect(dialog).toHaveTextContent("Post p1");
    expect(seen.data.product.channelBlocks.people).toEqual([BLOCKED]);
    expect(seen.data.product.spaces[0].threads[0].posts.find((row) => row.id === "p3").withheld).toBeTruthy();
    // One ask at the load and one at the return; the earlier posts ask nothing.
    expect(state.asks).toBe(2);
  });

  it.each(["en", "es"])("shows a linked post of somebody unblocked in another tab, and it stays (%s)", async (lang) => {
    const { state, dialog, seen, back } = await openPage(lang, { link: true });
    const words = lang === "es" ? "Palabras de la persona bloqueada" : SECRET;
    const line = new RegExp(translate(lang, "channelBlocks.blocked"));
    expect(await within(dialog).findByText(line)).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(words);
    state.people = [];
    await back();
    await waitFor(() => expect(dialog).toHaveTextContent(words));
    await settle();
    expect(dialog).toHaveTextContent(words);
    expect(within(dialog).queryByText(line)).toBeNull();
    expect(seen.data.product.channelBlocks.people).toEqual([]);
    expect(state.asks).toBe(2);
  });

  // Two orders: an answer that was held up says the opposite of a newer one, which only confirms the list on screen.
  it.each([["blocked", [BLOCKED], []], ["not blocked", [], [BLOCKED]]])("never lets an older answer win over a newer one that says the same as the page (%s)", async (_what, now, earlier) => {
    const { state, dialog, seen, back } = await openPage("en", { people: now });
    const answer = (people) => ({ data: { people, official: [], chapterId: "chapter" }, error: null });
    const right = async () => {
      await settle();
      expect(within(dialog).queryByRole("button", { name: "You blocked this person. Show post" }) !== null).toBe(now.length > 0);
      expect(dialog.textContent.includes(SECRET)).toBe(!now.length);
      expect(seen.data.product.channelBlocks.people).toEqual(now);
    };
    // Two reads of the open thread; no later question is answered, so a wrong list would stay.
    const first = Promise.withResolvers();
    state.next = [first.promise, Promise.resolve(answer(now))];
    state.fails = true;
    showEarlier(dialog, "en");
    await settle();
    await act(async () => { await seen.api.loadEarlierChannelPosts({ threadId: "thread-1", before: cursor }); });
    await act(async () => { first.resolve(answer(earlier)); });
    expect(await within(dialog).findByText("Post p1")).toBeInTheDocument();
    await right();
    // Two returns to the tab, the first one's answer held up.
    const held = Promise.withResolvers();
    state.fails = false;
    state.next = [held.promise, Promise.resolve(answer(now))];
    await back();
    await settle();
    await back();
    await settle();
    await act(async () => { held.resolve(answer(earlier)); });
    await right();
    expect(state.asks).toBe(3);
  });

  it.each([["messages", false], ["hub", false], ["messages", true], ["hub", true]])("opens %s after a short wait when the list never answers (known before: %s)", async (route, known) => {
    vi.useFakeTimers();
    const b = backend();
    const loader = createMemberSessionLoader(b.client, { id: ME });
    loaders.push(loader);
    if (known) await loader.loadRoute(route);
    b.state.wait = new Promise(() => {});
    loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    const settled = vi.fn();
    const pending = loader.loadRoute(route).then((data) => { settled(); return data; });
    await vi.advanceTimersByTimeAsync(2_400);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(settled).toHaveBeenCalled();
    const { product } = await pending;
    expect(loader.stateForRoute(route).status).toBe("loaded");
    expect(product.channelBlocksUnknown).toBe(!known);
    expect(product.channelsDegraded).toBe(!known);
    expect(loader.stateForRoute(route).refreshError).toBe("");
    expect(Boolean(product.spaces[0].threads[0].posts[2].withheld)).toBe(known);
  });

  it("applies a first list that comes too late at once, and asks no second time", async () => {
    vi.useFakeTimers();
    const b = backend();
    const late = Promise.withResolvers();
    b.state.wait = late.promise;
    const loader = createMemberSessionLoader(b.client, { id: ME });
    loaders.push(loader);
    const first = loader.loadRoute("messages");
    await vi.advanceTimersByTimeAsync(2_600);
    expect((await first).product).toMatchObject({ channelBlocks: null, channelBlocksUnknown: true });
    const told = vi.fn();
    loader.subscribe(told);
    late.resolve({ data: { people: [BLOCKED], official: [], chapterId: "chapter" }, error: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toHaveBeenCalled();
    const { product } = await loader.loadRoute("messages");
    expect(product).toMatchObject({ channelsDegraded: false, channelBlocks: { people: [BLOCKED] }, channelBlocksUnknown: false });
    expect(product.spaces[0].threads[0].posts[2].withheld).toBeTruthy();
    expect(b.state.asks).toBe(1);
  });

  it("puts nothing away by a late answer when a list was known and no sentence stood there", async () => {
    vi.useFakeTimers();
    const b = backend({ people: [] });
    const loader = createMemberSessionLoader(b.client, { id: ME });
    loaders.push(loader);
    await loader.loadRoute("messages");
    const late = Promise.withResolvers();
    b.state.wait = late.promise;
    loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    const again = loader.loadRoute("messages");
    await vi.advanceTimersByTimeAsync(2_600);
    await again;
    late.resolve({ data: { people: [BLOCKED], official: [], chapterId: "chapter" }, error: null });
    await vi.advanceTimersByTimeAsync(0);
    expect((await loader.loadRoute("messages")).product.spaces[0].threads[0].posts[2].body).toBe(SECRET);
  });

  it.each(["en", "es"])("opens the thread with the sentence, earlier posts too, and takes both away when a good list comes (%s)", async (lang) => {
    const { state, dialog, back } = await openPage(lang, { fails: true });
    const words = translate(lang, "channelBlocks.unknown");
    expect(within(dialog).getByText(words)).toBeInTheDocument();
    showEarlier(dialog, lang);
    const secret = lang === "es" ? "Palabras de la persona bloqueada" : SECRET;
    await waitFor(() => expect(dialog).toHaveTextContent(secret));
    expect(within(dialog).getByText(words)).toBeInTheDocument();
    state.fails = false;
    await back();
    await waitFor(() => expect(dialog).not.toHaveTextContent(secret));
    expect(within(dialog).queryByText(words)).toBeNull();
  });

  it.each([false, true])("accepts a late full replacement only if no newer Block intervened (second block: %s)", async (again) => {
    vi.useFakeTimers();
    const { loader, state, threadOf } = await load({ fails: true });
    const api = confirmPeerContactReadWrites({
      setBlock: async (id) => ({ id, blockedId: id, chapterId: "chapter" }),
    }, { userId: ME, getLoader: () => loader, getData: () => ({ member: { chapterId: "chapter" } }), isCurrent: () => true });
    await api.setBlock(BLOCKED, true);
    const late = Promise.withResolvers();
    state.next = [late.promise];
    const pending = loader.loadRoute("messages");
    await vi.advanceTimersByTimeAsync(2600);
    expect((await pending).product.channelBlocksUnknown).toBe(true);
    if (again) await api.setBlock(NAMESAKE, true);
    late.resolve({ data: { people: again ? [BLOCKED] : [BLOCKED, NAMESAKE], official: [], chapterId: "chapter" }, error: null });
    await vi.advanceTimersByTimeAsync(0);
    const next = await loader.loadRoute("messages");
    expect(threadOf(next).posts.map(p => Boolean(p.withheld))).toEqual([true, false, true]);
    expect(next.product.channelBlocksUnknown).toBe(again);
    expect(next.product.channelsDegraded).toBe(again);
  });

  it.each(["en", "es"])("keeps the warning after Home and a second block on another chapter's list (%s)", async (lang) => {
    const { loader, data, threadOf } = await load({ fails: true });
    const old = { people: [BLOCKED], official: [BLOCKED], chapterId: "other" };
    loader.confirmRows("rpc:get_my_channel_blocks", () => old);
    let shown = channelBlocksProjection(old)(data);
    const api = confirmPeerContactReadWrites({
      setBlock: async (id) => ({ id, blockedId: NAMESAKE, chapterId: "chapter" }),
    }, { userId: ME, getLoader: () => loader, isCurrent: () => true, getData: () => shown, setData: change => { shown = change(shown); } });
    await api.setBlock("peer-2", true);
    expect(shown.product.channelBlocksUnknown).toBe(true);
    const home = await loader.loadRoute("today");
    expect(threadOf(home).posts.map(p => Boolean(p.withheld))).toEqual([true, false, true]);
    const dialog = await openThread(lang, home);
    expect(dialog).toHaveTextContent(translate(lang, "channelBlocks.unknown"));
    expect(dialog).not.toHaveTextContent("Post p1");
  });

  // One block made while the list was unknown is not the list.
  it("keeps the sentence when only a block of this visit is known", async () => {
    const loaded = await load({ fails: true, people: [BLOCKED, NAMESAKE] });
    const shown = { data: loaded.data };
    const api = confirmPeerContactReadWrites({ setBlock: async (chat) => ({ id: chat, blockedId: BLOCKED, chapterId: "chapter" }) }, {
      userId: ME, getLoader: () => loaded.loader, isCurrent: () => true, getData: () => shown.data, setData: (apply) => { shown.data = apply(shown.data); } });
    await api.setBlock("peer-1", true);
    expect(shown.data.product.channelBlocksUnknown).toBe(true);
    expect((await loaded.loader.loadRoute("today")).product).toMatchObject({ channelBlocksUnknown: true, channelsDegraded: true });
    const again = await loaded.loader.loadRoute("messages");
    expect(loaded.threadOf(again).posts.map((row) => Boolean(row.withheld))).toEqual([false, false, true]);
    expect(again.product.channelBlocksUnknown).toBe(true);
    loaded.state.fails = false;
    loaded.loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    expect((await loaded.loader.loadRoute("messages")).product.channelBlocksUnknown).toBe(false);
  });

  // #16486: an office counts in the post's own chapter, however the list was read. A list of another chapter, or one
  // that names none, does not know the offices here, and the page says so.
  it.each([
    ["chapter", false, false], ["elsewhere", true, true], [undefined, true, true],
  ])("goes by the post's own chapter (list read in: %s)", async (chapterId, hidden, said) => {
    const rows = [post("old", BLOCKED, 10, { written_in_office: null }), post("notice", BLOCKED, 11, { written_in_office: true }), post("other", NAMESAKE, 12, { written_in_office: null })];
    const b = backend({ rows });
    b.state.answer = { people: [BLOCKED], official: [BLOCKED], chapterId };
    const loader = createMemberSessionLoader(b.client, { id: ME });
    loaders.push(loader);
    const right = ({ product }) => {
      const [thread] = product.spaces[0].threads;
      expect(thread.posts.map((row) => Boolean(row.withheld))).toEqual([hidden, false, false]);
      expect(thread.unreadCount).toBe(hidden ? 2 : 3);
      expect(product.channelBlocksUnknown).toBe(said);
      return product.channelBlocks;
    };
    const list = right(await loader.loadRoute("messages"));
    // Earlier posts, a linked post and the unread mark go by the same rule.
    const page = await loadEarlierChannelPosts(b.client, { threadId: "thread-1", before: { createdAt: "2026-12-24T15:00:00.000Z", id: "z" }, userId: ME });
    expect(followChannelBlocks(page.posts, list).map((row) => Boolean(row.withheld))).toEqual([hidden, false, false]);
    b.state.rows = rows.slice(0, 1);
    expect(Boolean(await loadChannelUnreadTarget(b.client, "space-1", ME, blocksInChapter(list, "chapter")))).toBe(!hidden);
    b.state.rows = rows;
    // Kept through a failed read, too.
    b.state.answer = undefined;
    b.state.fails = true;
    loader.invalidateResources(["rpc:get_my_channel_blocks"]);
    right(await loader.loadRoute("messages"));
  });

  it("does not warn a reader without a campaign, who has no channels", async () => {
    const b = backend();
    b.state.answer = { people: [BLOCKED], official: [], chapterId: null };
    const from = b.client.from;
    b.client.from = (table) => table === "member_profiles"
      ? new Proxy({}, { get: (_target, key, self) => (key === "then" ? (resolve) => resolve({ data: { id: ME, first_name: "Ada", full_name: "Ada Member", chapter_id: null }, error: null }) : () => self) }) : from(table);
    const loader = createMemberSessionLoader(b.client, { id: ME });
    loaders.push(loader);
    expect((await loader.loadRoute("messages")).product.channelBlocksUnknown).toBe(false);
  });
});

it("leaves a blocked person's posts out of My campaign's counts and first words", async () => {
  const { data } = await load({ rows: [post("p3", BLOCKED, 12, { body: SECRET }), post("p4", NAMESAKE, 14)] });
  data.product.spaces[0].threads[0].kind = "issue";
  render(wrap("en", <AltChapterPage data={data} product={data.product} onOpenThread={vi.fn()} />));
  expect(document.body).toHaveTextContent("Loading dock");
  expect(document.body).toHaveTextContent(translate("en", "altRecordPages.chPostsOne", { count: 1 }));
  expect(document.body).not.toHaveTextContent(SECRET);
});

// @vitest-environment node
// #15919: the task board and an open channel topic listen on one live topic of
// the chapter. Going straight from one to the other, or from one topic to the
// next, must keep hearing it. This is the real realtime client on a socket
// that never answers a leave, the slowest a server can be.
import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { subscribeToChapterTaskBoard } from "../src/lib/memberApi.js";
import { channelModerationApi } from "../src/features/messaging/channelModeration.js";

const TOPIC = "realtime:chapter-tasks:cedar";
const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });
let client;

function connect() {
  const wire = { joins: 0, leaves: 0, socket: null };
  class Socket {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    readyState = 0;
    constructor() { wire.socket = this; queueMicrotask(() => { this.readyState = 1; this.onopen?.({}); }); }
    answer(joinRef, ref, topic) { this.onmessage?.({ data: JSON.stringify([joinRef, ref, topic, "phx_reply", { status: "ok", response: {} }]) }); }
    send(text) {
      const [joinRef, ref, topic, event] = JSON.parse(text);
      if (event === "phx_leave") { wire.leaves += 1; return; }
      if (event === "phx_join") { wire.joins += 1; wire.joinRef = joinRef; }
      queueMicrotask(() => this.answer(joinRef, ref, topic));
    }
    close() { this.readyState = 3; this.onclose?.({ code: 1000, wasClean: true }); }
  }
  client = createClient("http://127.0.0.1:9", "anon", { realtime: { transport: Socket }, auth: { persistSession: false, autoRefreshToken: false } });
  // What the database sends to everybody on the topic.
  wire.says = (event, payload) => wire.socket.onmessage({ data: JSON.stringify([wire.joinRef, null, TOPIC, "broadcast", { type: "broadcast", event, payload }]) });
  return wire;
}
afterEach(async () => { client?.realtime.disconnect(); client = null; });

describe("the chapter's live topic", () => {
  it("still hears a removal after going straight from one topic to the next", async () => {
    const wire = connect();
    const api = channelModerationApi(client);
    const first = vi.fn(); const second = vi.fn();
    const closeFirst = api.onChannelPostRemoved("cedar", first);
    await settle();
    wire.says("channel_post_removed", { threadId: "one" });
    expect(first).toHaveBeenCalledWith("one");
    closeFirst();
    const closeSecond = api.onChannelPostRemoved("cedar", second);
    await settle();
    expect([wire.joins, wire.leaves]).toEqual([2, 1]);
    wire.says("channel_post_removed", { threadId: "two" });
    expect(second).toHaveBeenCalledWith("two");
    expect(first).toHaveBeenCalledTimes(1);
    closeSecond();
  });

  it("hears a removal after the task board, and the board after a topic", async () => {
    const wire = connect();
    const board = vi.fn(); const live = vi.fn(); const removed = vi.fn();
    const closeBoard = subscribeToChapterTaskBoard(client, "cedar", board, live);
    await settle();
    expect(live).toHaveBeenCalledTimes(1);
    closeBoard();
    const closeTopic = channelModerationApi(client).onChannelPostRemoved("cedar", removed);
    await settle();
    wire.says("channel_post_removed", { threadId: "one" });
    expect(removed).toHaveBeenCalledWith("one");
    closeTopic();
    const closeAgain = subscribeToChapterTaskBoard(client, "cedar", board, live);
    await settle();
    expect(live).toHaveBeenCalledTimes(2);
    wire.says("UPDATE", { operation: "UPDATE", table: "chapter_tasks", record: { id: "t1" } });
    expect(board).toHaveBeenCalledWith({ operation: "UPDATE", table: "chapter_tasks", record: { id: "t1" }, oldRecord: null });
    closeAgain();
  });

  it("tells a board that was left nothing, says it is live again when it comes back, and hears the next change", async () => {
    const wire = connect();
    const board = vi.fn(); const live = vi.fn();
    const change = (id) => wire.says("UPDATE", { operation: "UPDATE", table: "chapter_tasks", record: { id } });
    const heard = () => board.mock.calls.map(([event]) => event.record.id);
    const close = subscribeToChapterTaskBoard(client, "cedar", board, live);
    await settle();
    change("open");
    close();
    change("just closed");
    await settle();
    change("closed");
    expect(heard()).toEqual(["open"]);
    // Live again: this is where the app reads what it missed.
    const closeAgain = subscribeToChapterTaskBoard(client, "cedar", board, live);
    await settle();
    expect(live).toHaveBeenCalledTimes(2);
    change("back");
    expect(heard()).toEqual(["open", "back"]);
    closeAgain();
  });

  it("serves both at once, and closing one leaves the other listening", async () => {
    const wire = connect();
    const board = vi.fn(); const live = vi.fn(); const removed = vi.fn();
    const closeTopic = channelModerationApi(client).onChannelPostRemoved("cedar", removed);
    await settle();
    const closeBoard = subscribeToChapterTaskBoard(client, "cedar", board, live);
    expect(live).toHaveBeenCalledTimes(1);
    expect(wire.joins).toBe(1);
    closeTopic();
    await settle();
    expect(wire.leaves).toBe(0);
    wire.says("INSERT", { operation: "INSERT", table: "chapter_tasks", record: { id: "t1" } });
    wire.says("channel_post_removed", { threadId: "one" });
    expect(board).toHaveBeenCalledTimes(1);
    expect(removed).not.toHaveBeenCalled();
    closeBoard();
    await settle();
    expect(wire.leaves).toBe(1);
  });
});

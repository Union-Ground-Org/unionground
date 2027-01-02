// Record #13572, area 3 (#13743): Mark as unread waits for every
// read of its conversation still on its way, including one an earlier Messages
// sent before the member left and came back. The pending reads are held by App,
// which outlives the view, so a remount cannot lose one.
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { catalogue } from "../src/lib/i18n.js";

const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  return createMemberBackendHarness({ messageActions: true });
});
vi.mock("../src/lib/supabase.js", async original => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true,
  appAuthStorageUnavailable: false, appSupabase: backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));
vi.mock("../src/lib/memberSessionLoader.js", async original => {
  const implementation = await original();
  return { ...implementation, createMemberSessionLoader(...args) {
    let loader;
    loader = implementation.createMemberSessionLoader(backend.scopedClient(args[1], () => loader), args[1], { ...args[2], concurrency: 8 });
    backend.state.loader = loader;
    return loader;
  } };
});

const pause = () => new Promise(resolve => setTimeout(resolve, 0));
async function flush(work = () => {}) { await act(async () => { work(); await pause(); }); }
function go(view) {
  window.history.pushState({}, "", view === "today" ? "/m" : `/m/${view}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

// The read and unread writes on member_messages, held or recorded; every other
// query goes to the harness as before. A write that lands moves the server's
// count (member_conversation_summaries) as the database would.
const writes = { reads: [], unread: [], heldUnread: [], holdReads: true, holdUnread: false, refuseReads: false };
let originalFrom;
function serverCount(unread) {
  backend.state.rows["table:member_conversation_summaries"] = [{ conversation_id: "conv", latest_message: "A note from the steward", unread_count: unread }];
}
beforeEach(() => {
  vi.stubEnv("MODE", "authenticated-model");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("inert model backend")));
  vi.stubGlobal("matchMedia", query => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {} }));
  localStorage.clear(); sessionStorage.clear();
  window.scrollTo = vi.fn(); window.history.replaceState({}, "", "/m");
  writes.reads = []; writes.unread = []; writes.heldUnread = []; writes.holdReads = true; writes.holdUnread = false; writes.refuseReads = false;
  Object.assign(backend.state, {
    session: { user: backend.user("model-a"), access_token: "model-token" },
    loader: null, pending: [], operations: [], hold: false, holdResource: null, fail: null, errors: {}, subscribers: [], namedSubscribers: {},
    rows: {
      "rpc:get_member_organization_configuration": { regionalFormats: { country: "US" } },
      "table:member_conversations": [{ id: "conv", title: "Review Steward", counterpart_name: "Review Steward", counterpart_role: "steward" }],
      "table:member_messages": [{ id: "steward-note", conversation_id: "conv", user_id: "model-a", body: "A note from the steward", sender_kind: "steward", created_at: "2026-09-06T00:00:00Z", read_at: null }],
    },
  });
  originalFrom ??= backend.client.from;
  backend.client.from = (table) => {
    if (table !== "member_messages") return originalFrom(table);
    const calls = [];
    const query = new Proxy({}, { get(_target, key) {
      if (key === "then") {
        return (resolve, reject) => {
          const update = calls.find(([name]) => name === "update");
          if (update && update[1][0].read_at) {
            if (writes.refuseReads) return Promise.resolve({ data: null, error: { code: "42501", message: "read refused" } }).then(resolve, reject);
            if (!writes.holdReads) { serverCount(0); return Promise.resolve({ data: [{ id: "steward-note" }], error: null }).then(resolve, reject); }
            return new Promise(done => { writes.reads.push(() => { serverCount(0); done({ data: [{ id: "steward-note" }], error: null }); }); }).then(resolve, reject);
          }
          // Mark as unread's lookup of the steward's newest message.
          if (!update && calls.some(([name, args]) => name === "eq" && args[0] === "sender_kind") && calls.some(([name]) => name === "limit")) {
            return Promise.resolve({ data: [{ id: "steward-note" }], error: null }).then(resolve, reject);
          }
          if (update) {
            writes.unread.push(update[1][0]);
            if (writes.holdUnread) return new Promise(done => { writes.heldUnread.push(() => { serverCount(1); done({ data: [{ id: "steward-note" }], error: null }); }); }).then(resolve, reject);
            serverCount(1);
            return Promise.resolve({ data: [{ id: "steward-note" }], error: null }).then(resolve, reject);
          }
          let real = originalFrom(table);
          for (const [name, args] of calls) real = real[name](...args);
          return real.then(resolve, reject);
        };
      }
      return (...args) => { calls.push([key, args]); return query; };
    } });
    return query;
  };
});
afterEach(() => { backend.client.from = originalFrom; vi.restoreAllMocks(); cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("waits for an opening read sent before the worker left Messages and came back", async () => {
  render(<App />); await screen.findByRole("heading", { name: /Model/ });
  await flush(() => go("messages"));
  fireEvent.click(await screen.findByRole("button", { name: "Message your committee contact" }));
  await waitFor(() => expect(writes.reads).toHaveLength(1));
  // Leave Messages and come back: the view that sent that read is gone.
  await flush(() => go("today")); await flush(() => go("messages"));
  fireEvent.click(await screen.findByRole("button", { name: "Message your committee contact" }));
  await waitFor(() => expect(writes.reads).toHaveLength(2));
  await flush(() => writes.reads[1]());
  fireEvent.click(await screen.findByRole("button", { name: catalogue.en["markUnread.button"] }));
  await flush(); await flush();
  expect(writes.unread).toHaveLength(0);
  await flush(() => writes.reads[0]());
  await waitFor(() => expect(writes.unread).toEqual([{ read_at: null }]));
});

it("waits for a channel's opening read before marking its space unread and retains that count after a failed cursor refresh", async () => {
  const rows = backend.state.rows;
  rows["table:chapter_spaces"] = [{ id: "space-1", name: "Workplace", chapter_id: "chapter-model", visibility: "chapter" }];
  rows["table:chapter_threads"] = [{ id: "thread-1", space_id: "space-1", title: "Shift discussion", kind: "issue", status: "open" }];
  rows["table:chapter_thread_posts"] = [{ id: "latest", thread_id: "thread-1", author_id: "model-b", body: "Shift details", created_at: "2026-12-10T12:00:00Z" }];
  rows["table:chapter_space_reads"] = [{ space_id: "space-1", last_read_at: "2026-12-11T12:00:00Z" }];
  const originalRpc = backend.client.rpc;
  let finishRead;
  let unreadWrites = 0;
  backend.client.rpc = (name, args) => {
    if (name === "mark_chapter_space_read") return new Promise(resolve => { finishRead = () => resolve({ data: null, error: null }); });
    if (name === "mark_chapter_space_unread_top_level") {
      unreadWrites += 1;
      backend.state.fail = "table:chapter_space_reads";
      return Promise.resolve({ data: null, error: null });
    }
    return originalRpc(name, args);
  };
  try {
    render(<App />); await screen.findByRole("heading", { name: /Model/ });
    await flush(() => go("organize/organize?thread=thread-1"));
    fireEvent.click(await screen.findByRole("button", { name: "Mark as unread" }));
    await flush();
    expect(unreadWrites).toBe(0);
    await flush(() => finishRead());
    await waitFor(() => expect(unreadWrites).toBe(1));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Shift discussion" })).toBeNull());
    await flush(() => go("messages"));
    // The failed channel refresh is unknown, while the confirmed landed
    // unread still exists in the session projection on every page.
    expect(backend.state.loader.inspect().get("table:chapter_space_reads")?.failure).toBeTruthy();
    const projected = await backend.state.loader.loadRoute("messages");
    expect(projected.product.spaces[0].threads[0].unreadCount).toBe(1);
  } finally { backend.client.rpc = originalRpc; }
});

it("keeps a landed unread after a refused Catch up Mark as read, over later projections", async () => {
  const state = backend.state;
  state.rows["table:member_messages"] = [{ ...state.rows["table:member_messages"][0], read_at: "2026-09-06T01:00:00Z" }];
  writes.holdReads = false;
  render(<App />); await screen.findByRole("heading", { name: /Model/ });
  await flush(() => go("messages"));
  fireEvent.click(await screen.findByRole("button", { name: "Message your committee contact" }));
  await flush(); await flush();
  // The unread lands; the read after it fails, so the mark is kept locally.
  state.fail = "table:member_messages";
  fireEvent.click(await screen.findByRole("button", { name: catalogue.en["markUnread.button"] }));
  await waitFor(() => expect(writes.unread).toEqual([{ read_at: null }]));
  // "Catch up, 1 unread conversation" (the singular form of catchUp.buttonCount).
  const counted = /^Catch up, 1 unread conversation/;
  fireEvent.click(await screen.findByRole("button", { name: counted }));
  // Catch up's Mark as read is refused.
  writes.refuseReads = true;
  fireEvent.click(await screen.findByRole("button", { name: catalogue.en["catchUp.markRead"] }));
  await screen.findByText(catalogue.en["catchUp.failed"]);
  await flush(() => go("today")); await flush(() => go("messages"));
  expect(await screen.findByRole("button", { name: counted })).toBeInTheDocument();
});

// #13743: the unread is confirmed at the write, not through the
// refresh of whichever page shows when it lands. The member leaves for Home
// while it is on its way; Home reads none of the conversation reads; back on
// Messages the summaries read fails over its zero count.
it("keeps an unread that landed after the worker left Messages for Home", async () => {
  const state = backend.state;
  state.rows["table:member_messages"] = [{ ...state.rows["table:member_messages"][0], read_at: "2026-09-06T01:00:00Z" }];
  writes.holdReads = false;
  writes.holdUnread = true;
  render(<App />); await screen.findByRole("heading", { name: /Model/ });
  await flush(() => go("messages"));
  fireEvent.click(await screen.findByRole("button", { name: "Message your committee contact" }));
  await flush(); await flush();
  fireEvent.click(await screen.findByRole("button", { name: catalogue.en["markUnread.button"] }));
  await waitFor(() => expect(writes.heldUnread).toHaveLength(1));
  await flush(() => go("today"));
  await flush(() => writes.heldUnread[0]());
  await flush(); await flush();
  state.fail = "table:member_conversation_summaries";
  await flush(() => go("messages"));
  expect(await screen.findByRole("button", { name: catalogue.en["catchUp.buttonCount.one"] })).toBeInTheDocument();
  // Only a good read of the conversation after the write ends it: here the
  // server reads it as read (another device), so the count goes.
  // A failed read stays failed until it is read again (Try again does this).
  // Meanwhile another device read the conversation.
  serverCount(0);
  state.fail = null;
  await flush(() => go("today"));
  await flush(() => state.loader.retryFailedResources(["table:member_conversation_summaries"]));
  await flush(() => go("messages"));
  expect(await screen.findByRole("button", { name: catalogue.en["catchUp.buttonCount"].replace("{n}", "0") })).toBeInTheDocument();
});

// #13743, the same mechanism for a read: a Catch up Mark as read that
// landed holds on every page even when the reads after it fail and keep the
// old count.
it("keeps a landed Catch up Mark as read after the summaries refresh fails, on leaving and coming back", async () => {
  const state = backend.state;
  state.rows["table:member_conversation_summaries"] = [{ conversation_id: "conv", latest_message: "A note from the steward", unread_count: 1 }];
  writes.holdReads = false;
  render(<App />); await screen.findByRole("heading", { name: /Model/ });
  await flush(() => go("messages"));
  fireEvent.click(await screen.findByRole("button", { name: catalogue.en["catchUp.buttonCount.one"] }));
  state.fail = "table:member_conversation_summaries";
  fireEvent.click(await screen.findByRole("button", { name: catalogue.en["catchUp.markRead"] }));
  await screen.findByText(catalogue.en["catchUp.doneTitle"]);
  expect(writes.reads).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: catalogue.en["catchUp.back"] }));
  await flush(() => go("today")); await flush(() => go("messages"));
  expect(await screen.findByRole("button", { name: catalogue.en["catchUp.buttonCount"].replace("{n}", "0") })).toBeInTheDocument();
});

// #13827: what was kept for a landed read stands in only
// for the read that failed. With the messages read failing, a good summaries
// read that counts a message the steward sent after the read still wins.
it("counts a steward message sent after a landed Catch up Mark as read while the messages read fails (#13827)", async () => {
  const state = backend.state;
  serverCount(1);
  writes.holdReads = false;
  render(<App />); await screen.findByRole("heading", { name: /Model/ });
  await flush(() => go("messages"));
  fireEvent.click(await screen.findByRole("button", { name: catalogue.en["catchUp.buttonCount.one"] }));
  state.fail = "table:member_messages";
  fireEvent.click(await screen.findByRole("button", { name: catalogue.en["catchUp.markRead"] }));
  await screen.findByText(catalogue.en["catchUp.doneTitle"]);
  fireEvent.click(screen.getByRole("button", { name: catalogue.en["catchUp.back"] }));
  // The steward writes again; the next summaries read counts it.
  serverCount(1);
  await flush(() => go("today"));
  await flush(() => state.loader.invalidateResources(["table:member_conversation_summaries"]));
  await flush(() => go("messages"));
  expect(await screen.findByRole("button", { name: catalogue.en["catchUp.buttonCount.one"] })).toBeInTheDocument();
});

// #13909: a second read of a conversation, while the messages and
// summaries refreshes keep failing, must not bring back the count the first
// read cleared. The second read covers the message the first one already
// shows as read.
it("keeps a conversation read when it is opened again while the messages and summaries refreshes fail (#13909 read)", async () => {
  const state = backend.state;
  serverCount(1);
  writes.holdReads = false;
  render(<App />); await screen.findByRole("heading", { name: /Model/ });
  await flush(() => go("messages"));
  expect(await screen.findByRole("button", { name: catalogue.en["catchUp.buttonCount.one"] })).toBeInTheDocument();
  state.errors = {
    "table:member_messages": { code: "PGRST000", message: "messages read failed" },
    "table:member_conversation_summaries": { code: "PGRST000", message: "summaries read failed" },
  };
  const zero = catalogue.en["catchUp.buttonCount"].replace("{n}", "0");
  for (let visit = 0; visit < 2; visit += 1) {
    fireEvent.click(await screen.findByRole("button", { name: "Message your committee contact" }));
    await flush(); await flush(); await flush();
    await flush(() => go("today")); await flush(() => go("messages"));
    expect(await screen.findByRole("button", { name: zero })).toBeInTheDocument();
  }
});

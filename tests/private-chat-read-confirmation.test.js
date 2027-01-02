import { describe, expect, it, vi } from "vitest";
import { confirmPeerContactReadWrites, confirmedPeerReadProjection } from "../src/features/messaging/confirmedPeerReadState.js";
import { createMemberSessionLoader } from "../src/lib/memberSessionLoader.js";

const message = (id, unread = true, sentByMe = false) => ({ id, unread, sentByMe, body: id, createdAt: "2026-12-10T10:00:00Z" });
const chat = (messages = [message("one")], unreadCount = 1) => ({ id: "chat", peerName: "Lee Example", peerInitials: "LE", updatedAt: "2026-12-10T10:00:00Z", messages, unreadCount });
const data = (conversation) => ({ member: { id: "reader" }, peerContact: { available: true, canRequest: false, code: "", incoming: [], outgoing: [], conversations: [conversation] } });
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };

describe("confirmed private-chat state", () => {
  it("preserves messages that arrived after a read began and never makes one's own messages unread", () => {
    const before = chat();
    const apply = confirmedPeerReadProjection("chat", before, { unreadCount: 0 }, false);
    const next = apply(data(chat([message("one"), message("new"), message("mine", true, true)], 2))).peerContact.conversations[0];
    expect(next.unreadCount).toBe(1);
    expect(next.messages.map((row) => row.unread)).toEqual([false, true, false]);
    expect(apply(null)).toBeNull();
    expect(apply({ peerContact: { conversations: [] } })).toEqual({ peerContact: { conversations: [] } });
  });

  it("marks only the newest inbound row and accepts no malformed success", () => {
    const before = chat([message("one", false), message("two", false), message("mine", false, true)], 0);
    const next = confirmedPeerReadProjection("chat", before, { unreadCount: 1 }, true)(data(before)).peerContact.conversations[0];
    expect(next.unreadCount).toBe(1);
    expect(next.messages.map((row) => row.unread)).toEqual([false, true, false]);
    for (const result of [undefined, {}, { unreadCount: -1 }, { unreadCount: "0" }]) {
      expect(() => confirmedPeerReadProjection("chat", before, result, false)).toThrow();
    }
    expect(confirmedPeerReadProjection("chat", before, { unreadCount: 0 }, true)(data(before)).peerContact.conversations[0].unreadCount).toBe(0);
  });

  function writer(raw = {}) {
    let currentData = data(chat());
    let current = true;
    const firstLoader = { confirmProjection: vi.fn() };
    let loader = firstLoader;
    const setData = vi.fn((apply) => { currentData = apply(currentData); });
    const api = confirmPeerContactReadWrites(raw, { userId: "reader", getLoader: () => loader, getData: () => currentData, setData, isCurrent: () => current });
    return { api, firstLoader, setData, get data() { return currentData; }, replace() { current = false; loader = {}; } };
  }

  it("confirms a late unread after leaving Messages, and serializes a read from its earlier mount", async () => {
    const read = deferred();
    const unread = vi.fn().mockResolvedValue({ unreadCount: 1 });
    const context = writer({ markRead: () => read.promise, markUnread: unread });
    const pendingRead = context.api.markRead("chat");
    const pendingUnread = context.api.markUnread("chat");
    await Promise.resolve();
    expect(unread).not.toHaveBeenCalled();
    read.resolve({ unreadCount: 0 });
    await pendingRead; await pendingUnread;
    expect(context.firstLoader.confirmProjection).toHaveBeenCalledTimes(2);
    expect(context.data.peerContact.conversations[0].unreadCount).toBe(1);
  });

  it("never publishes or sends a deferred opposite write after the account changes", async () => {
    const read = deferred();
    const unread = vi.fn().mockResolvedValue({ unreadCount: 1 });
    const context = writer({ markRead: () => read.promise, markUnread: unread });
    const pendingRead = context.api.markRead("chat");
    const pendingUnread = context.api.markUnread("chat");
    context.replace();
    read.resolve({ unreadCount: 0 });
    await pendingRead;
    await expect(pendingUnread).rejects.toThrow("Session changed");
    expect(unread).not.toHaveBeenCalled();
    expect(context.setData).not.toHaveBeenCalled();
    expect(context.firstLoader.confirmProjection).not.toHaveBeenCalled();
  });

  it("propagates a refused read, and still allows a later unread", async () => {
    const context = writer({ markRead: vi.fn().mockRejectedValue(new Error("refused")), markUnread: vi.fn().mockResolvedValue({ unreadCount: 1 }) });
    await expect(context.api.markRead("chat")).rejects.toThrow("refused");
    await expect(context.api.markUnread("chat")).resolves.toEqual({ unreadCount: 1 });
    expect(confirmPeerContactReadWrites(null, {})).toBeNull();
    expect(confirmPeerContactReadWrites({ list: vi.fn() }, {})).not.toHaveProperty("markRead");
  });

  it("keeps outstanding reads across a same-session token refresh replacing the API", async () => {
    const reads = new Map();
    const pending = deferred();
    let currentData = data(chat());
    const loader = { confirmProjection: vi.fn() };
    const context = { userId: "reader", reads, getLoader: () => loader, getData: () => currentData,
      setData: (apply) => { currentData = apply(currentData); }, isCurrent: () => true };
    const beforeRefresh = confirmPeerContactReadWrites({ markRead: () => pending.promise }, context);
    const read = beforeRefresh.markRead("chat");
    const unread = vi.fn().mockResolvedValue({ unreadCount: 1 });
    const afterRefresh = confirmPeerContactReadWrites({ markUnread: unread }, context);
    const opposite = afterRefresh.markUnread("chat");
    await Promise.resolve();
    expect(unread).not.toHaveBeenCalled();
    pending.resolve({ unreadCount: 0 });
    await read; await opposite;
    expect(currentData.peerContact.conversations[0].unreadCount).toBe(1);
    expect(beforeRefresh.readStateScope).toBe(reads);
    expect(afterRefresh.readStateScope).toBe(reads);
  });

  it("orders a later Catch up read after an accepted unread across wrapper replacements", async () => {
    const reads = new Map();
    const pending = deferred();
    let currentData = data(chat());
    const loader = { confirmProjection: vi.fn() };
    const options = { userId: "reader", reads, getLoader: () => loader, getData: () => currentData,
      setData: (apply) => { currentData = apply(currentData); }, isCurrent: () => true };
    const earlier = confirmPeerContactReadWrites({ markUnread: () => pending.promise }, options);
    const unread = earlier.markUnread("chat");
    await Promise.resolve();
    const markRead = vi.fn().mockResolvedValue({ unreadCount: 0 });
    const replacement = confirmPeerContactReadWrites({ markRead }, options);
    const read = replacement.markRead("chat");
    try {
      await Promise.resolve();
      expect(markRead).not.toHaveBeenCalled();
    } finally {
      pending.resolve({ unreadCount: 1 });
      await unread; await read;
    }
    expect(currentData.peerContact.conversations[0].unreadCount).toBe(0);
    expect(loader.confirmProjection).toHaveBeenCalledTimes(2);
  });

  it("continues after a refused unread without holding writes to another chat", async () => {
    const markRead = vi.fn().mockResolvedValue({ unreadCount: 0 });
    const context = writer({ markUnread: vi.fn().mockRejectedValue(new Error("refused")), markRead });
    const unread = context.api.markUnread("chat");
    const refusal = expect(unread).rejects.toThrow("refused");
    const read = context.api.markRead("chat");
    const independent = context.api.markRead("other");
    expect(markRead.mock.calls).toEqual([["other"]]);
    await refusal; await read; await independent;
    expect(context.data.peerContact.conversations[0].unreadCount).toBe(0);
  });

  it("keeps a confirmed unread over a failed peer refresh until a good peer read after it", async () => {
    const original = chat([message("one", false)], 0);
    let failing = false;
    const client = {
      from(table) {
        const query = new Proxy({}, { get(_target, key) {
          if (key === "then") return (resolve, reject) => Promise.resolve({ data: table === "member_profiles"
            ? { id: "reader", first_name: "Lee", full_name: "Lee Example", chapter_id: "test-chapter" } : [], error: null }).then(resolve, reject);
          return () => query;
        } });
        return query;
      },
      async rpc(name) {
        if (name !== "list_reward_peer_contact") return { data: null, error: null };
        return failing ? { data: null, error: { code: "PGRST000", message: "unavailable" }, status: 500 }
          : { data: data(original).peerContact, error: null };
      },
    };
    const loader = createMemberSessionLoader(client, { id: "reader" });
    try {
      expect((await loader.loadRoute("messages")).peerContact.conversations[0].unreadCount).toBe(0);
      const api = confirmPeerContactReadWrites({ markUnread: vi.fn().mockResolvedValue({ unreadCount: 1 }) }, {
        userId: "reader", getLoader: () => loader, getData: () => data(original), setData: vi.fn(), isCurrent: () => true,
      });
      await api.markUnread("chat");
      failing = true;
      expect((await loader.loadRoute("messages")).peerContact.conversations[0].unreadCount).toBe(1);
      failing = false;
      loader.retryFailedResources(["rpc:list_reward_peer_contact"]);
      expect((await loader.loadRoute("messages")).peerContact.conversations[0].unreadCount).toBe(0);
    } finally { loader.dispose(); }
  });

  // #16465, found by the gate on #16770: the page is projected again after a block.
  it.each([["blocked_by_viewer", "open", true], ["open", "blocked_by_viewer", false]])(
    "after the confirmed answer %s: hides at once, shows only with a good read, also over a failed one", async (after, before, blocked) => {
      let failing = false;
      let served = before;
      const client = {
        from(table) {
          const query = new Proxy({}, { get(_target, key) {
            if (key === "then") return (resolve, reject) => Promise.resolve({ data: table === "member_profiles"
              ? { id: "reader", first_name: "Lee", full_name: "Lee Example", chapter_id: "test-chapter" } : [], error: null }).then(resolve, reject);
            return () => query;
          } });
          return query;
        },
        async rpc(name) {
          if (name !== "list_reward_peer_contact") return { data: null, error: null };
          return failing ? { data: null, error: { code: "PGRST000", message: "unavailable" }, status: 500 }
            : { data: data({ ...chat(), state: served }).peerContact, error: null };
        },
      };
      const loader = createMemberSessionLoader(client, { id: "reader" });
      try {
        let shown = await loader.loadRoute("messages");
        const state = () => shown.peerContact.conversations[0].state;
        expect(state()).toBe(before);
        // Today's answer: the chat and its state, nobody named.
        const api = confirmPeerContactReadWrites({ setBlock: vi.fn().mockResolvedValue({ id: "chat", state: after }) }, {
          userId: "reader", getLoader: () => loader, getData: () => shown, setData: (apply) => { shown = apply(shown); }, isCurrent: () => true,
        });
        failing = true;
        // #16797: the answer to Unblock shows nothing by itself.
        const until = blocked ? after : before;
        await api.setBlock("chat", blocked);
        expect(state()).toBe(until);
        shown = await loader.loadRoute("messages");
        expect(state()).toBe(until);
        // The next good read decides, whatever it says.
        failing = false;
        served = "closed";
        loader.retryFailedResources(["rpc:list_reward_peer_contact"]);
        shown = await loader.loadRoute("messages");
        expect(state()).toBe("closed");
      } finally { loader.dispose(); }
    });

  // #16770: the answer is lost, so nobody confirms the state. The list
  // from before the write must not come back with the next projection.
  it.each([
    ["Block", "open", "blocked_by_viewer", true, false], ["Unblock", "blocked_by_viewer", "open", false, false],
    ["Block, with an older read on its way", "open", "blocked_by_viewer", true, true],
  ])("reads the chats again after a lost answer to %s", async (_name, before, after, blocked, onItsWay) => {
    let served = before;
    let hold = null;
    const client = {
      from(table) {
        const query = new Proxy({}, { get(_target, key) {
          if (key === "then") return (resolve, reject) => Promise.resolve({ data: table === "member_profiles"
            ? { id: "reader", first_name: "Lee", full_name: "Lee Example", chapter_id: "test-chapter" } : [], error: null }).then(resolve, reject);
          return () => query;
        } });
        return query;
      },
      async rpc(name) {
        if (name !== "list_reward_peer_contact") return { data: null, error: null };
        const answer = { data: data({ ...chat(), state: served }).peerContact, error: null };
        if (hold) { const { promise } = hold; hold.reached.resolve(); hold = null; await promise; }
        return answer;
      },
    };
    const loader = createMemberSessionLoader(client, { id: "reader" });
    try {
      expect((await loader.loadRoute("messages")).peerContact.conversations[0].state).toBe(before);
      let older = null;
      const release = deferred();
      if (onItsWay) {
        const reached = deferred();
        hold = { promise: release.promise, reached };
        loader.invalidateResources(["rpc:list_reward_peer_contact"]);
        older = loader.loadRoute("messages");
        await reached.promise;
      }
      const api = confirmPeerContactReadWrites({ setBlock: async () => { served = after; throw new TypeError("Failed to fetch"); } }, {
        userId: "reader", getLoader: () => loader, getData: () => null, setData: vi.fn(), isCurrent: () => true,
      });
      await expect(api.setBlock("chat", blocked)).rejects.toThrow("Failed to fetch");
      release.resolve();
      if (older) expect((await older).peerContact.conversations[0].state).toBe(after);
      expect((await loader.loadRoute("messages")).peerContact.conversations[0].state).toBe(after);
    } finally { loader.dispose(); }
  });

  // #16797: the session's own read failed, the page's own read did not. What the
  // page read stands until the next good read, whatever arrives live meanwhile.
  it.each([["Block", "open", "blocked_by_viewer", true], ["Unblock", "blocked_by_viewer", "open", false]])(
    "keeps the state the page read after a lost answer to %s while the session's own read fails", async (_name, before, after, blocked) => {
      let served = before;
      let failing = false;
      const client = {
        from(table) {
          const query = new Proxy({}, { get(_target, key) {
            if (key === "then") return (resolve, reject) => Promise.resolve({ data: table === "member_profiles"
              ? { id: "reader", first_name: "Lee", full_name: "Lee Example", chapter_id: "test-chapter" } : [], error: null }).then(resolve, reject);
            return () => query;
          } });
          return query;
        },
        async rpc(name) {
          if (name !== "list_reward_peer_contact") return { data: null, error: null };
          return failing ? { data: null, error: { code: "PGRST000", message: "unavailable" }, status: 500 }
            : { data: data({ ...chat(), state: served }).peerContact, error: null };
        },
      };
      const loader = createMemberSessionLoader(client, { id: "reader" });
      try {
        let shown = await loader.loadRoute("messages");
        let current = true;
        const state = () => shown.peerContact.conversations[0].state;
        const api = confirmPeerContactReadWrites({ setBlock: async () => { served = after; failing = true; throw new TypeError("Failed to fetch"); } }, {
          userId: "reader", getLoader: () => loader, getData: () => shown, setData: (apply) => { shown = apply(shown); }, isCurrent: () => current,
        });
        await expect(api.setBlock("chat", blocked)).rejects.toThrow("Failed to fetch");
        // Without the state the page read, the next event brings the old one back.
        expect((await loader.loadRoute("messages")).peerContact.conversations[0].state).toBe(before);
        api.confirmBlockState("chat", after);
        expect(state()).toBe(after);
        shown = await loader.loadRoute("messages");
        expect(state()).toBe(after);
        // Neither a state nobody knows nor another session's answer counts.
        api.confirmBlockState("chat", "something else");
        current = false;
        api.confirmBlockState("chat", "closed");
        expect(state()).toBe(after);
        failing = false;
        served = "closed";
        loader.retryFailedResources(["rpc:list_reward_peer_contact"]);
        shown = await loader.loadRoute("messages");
        expect(state()).toBe("closed");
      } finally { loader.dispose(); }
    });

  // #16797: the other person closed the chat meanwhile and the server says why.
  // The reason stands with the state, through a failed read, until a good one.
  it("keeps why the chat is closed with the state the page read, while the session's own read fails", async () => {
    let served = { state: "blocked_by_viewer" };
    let failing = false;
    const client = {
      from(table) {
        const query = new Proxy({}, { get(_target, key) {
          if (key === "then") return (resolve, reject) => Promise.resolve({ data: table === "member_profiles"
            ? { id: "reader", first_name: "Lee", full_name: "Lee Example", chapter_id: "test-chapter" } : [], error: null }).then(resolve, reject);
          return () => query;
        } });
        return query;
      },
      async rpc(name) {
        if (name !== "list_reward_peer_contact") return { data: null, error: null };
        return failing ? { data: null, error: { code: "PGRST000", message: "unavailable" }, status: 500 }
          : { data: data({ ...chat(), ...served }).peerContact, error: null };
      },
    };
    const loader = createMemberSessionLoader(client, { id: "reader" });
    try {
      let shown = await loader.loadRoute("messages");
      const now = () => { const { state, closedReason } = shown.peerContact.conversations[0]; return [state, closedReason]; };
      const api = confirmPeerContactReadWrites({ setBlock: async () => { failing = true; throw new TypeError("Failed to fetch"); } }, {
        userId: "reader", getLoader: () => loader, getData: () => shown, setData: (apply) => { shown = apply(shown); }, isCurrent: () => true,
      });
      await expect(api.setBlock("chat", false)).rejects.toThrow("Failed to fetch");
      api.confirmBlockState("chat", "closed", "rep_coverage_ended");
      expect(now()).toEqual(["closed", "rep_coverage_ended"]);
      shown = await loader.loadRoute("messages");
      expect(now()).toEqual(["closed", "rep_coverage_ended"]);
      // Read again without a reason: the older one is not kept.
      api.confirmBlockState("chat", "closed", null);
      expect(now()).toEqual(["closed", undefined]);
      failing = false;
      served = { state: "closed", closedReason: "own_coverage_ended" };
      loader.retryFailedResources(["rpc:list_reward_peer_contact"]);
      shown = await loader.loadRoute("messages");
      expect(now()).toEqual(["closed", "own_coverage_ended"]);
    } finally { loader.dispose(); }
  });

  it("leaves another session's list alone when an answer is lost", async () => {
    const invalidateResources = vi.fn();
    let loader = { invalidateResources };
    const api = confirmPeerContactReadWrites({ setBlock: async () => { loader = { invalidateResources }; throw new TypeError("Failed to fetch"); } }, {
      userId: "reader", getLoader: () => loader, getData: () => null, setData: vi.fn(), isCurrent: () => true });
    await expect(api.setBlock("chat", true)).rejects.toThrow();
    expect(invalidateResources).not.toHaveBeenCalled();
  });
});

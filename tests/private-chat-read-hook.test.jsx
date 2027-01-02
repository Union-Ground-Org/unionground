import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePeerReadState } from "../src/features/messaging/usePeerReadState.js";
import { confirmPeerContactReadWrites } from "../src/features/messaging/confirmedPeerReadState.js";

afterEach(cleanup);
const chat = { id: "chat", unreadCount: 1, updatedAt: "2026-12-10T12:00:00Z", messages: [{ id: "one", sentByMe: false, unread: true }] };
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
function show(api, extra = {}) {
  let workspace = { conversations: [chat] };
  const onChange = vi.fn((apply) => { workspace = apply(workspace); });
  const props = { memberId: "reader", api, workspace, conversation: chat, onChange, ...extra };
  const view = renderHook((current) => usePeerReadState(current), { initialProps: props });
  return { ...view, props, onChange, get workspace() { return workspace; } };
}

it("drops an opening read's answer after unmount or an account change", async () => {
  for (const change of ["unmount", "account"]) {
    const read = deferred();
    const api = { markRead: vi.fn(() => read.promise) };
    const view = show(api);
    await act(async () => {});
    expect(api.markRead).toHaveBeenCalledTimes(1);
    if (change === "unmount") view.unmount();
    else view.rerender({ ...view.props, memberId: "other", conversation: null });
    await act(async () => { read.resolve({ unreadCount: 0 }); });
    expect(view.onChange).not.toHaveBeenCalled();
    view.unmount();
  }
});

it("retains a newer message when an old opening read lands", async () => {
  const read = deferred();
  const view = show({ markRead: () => read.promise });
  await act(async () => {});
  const newer = { ...chat, updatedAt: "2026-12-10T12:01:00Z", unreadCount: 2,
    messages: [...chat.messages, { id: "two", sentByMe: false, unread: true }] };
  view.props.onChange(() => ({ conversations: [newer] }));
  view.rerender({ ...view.props, workspace: view.workspace, conversation: newer });
  await act(async () => { read.resolve({ unreadCount: 0 }); });
  expect(view.workspace.conversations[0].unreadCount).toBe(2);
});

it("writes nothing in a practice session or for an unavailable conversation", async () => {
  const api = { markRead: vi.fn(), markUnread: vi.fn() };
  const view = show(api, { practice: true });
  await act(async () => {});
  await expect(view.result.current.markRead("chat")).rejects.toThrow();
  await expect(view.result.current.markUnread("chat")).rejects.toThrow();
  expect(api.markRead).not.toHaveBeenCalled();
  expect(api.markUnread).not.toHaveBeenCalled();
  view.rerender({ ...view.props, practice: false, workspace: null, conversation: null });
  await expect(view.result.current.markRead("missing")).rejects.toThrow();
  await expect(view.result.current.markUnread("missing")).rejects.toThrow();
});

it("does not clear a count from a malformed success and allows retry", async () => {
  const markRead = vi.fn().mockResolvedValueOnce({}).mockResolvedValue({ unreadCount: 0 });
  const view = show({ markRead });
  await act(async () => {});
  expect(view.onChange).not.toHaveBeenCalled();
  await act(async () => { await view.result.current.markRead("chat"); });
  expect(view.workspace.conversations[0].unreadCount).toBe(0);
});

it("hands accepted unread to the session owner before navigation unmounts its reader", async () => {
  const read = deferred();
  const unread = vi.fn().mockResolvedValue({ unreadCount: 1 });
  let globalData = { member: { id: "reader" }, peerContact: { conversations: [chat] } };
  const loader = { confirmProjection: vi.fn() };
  const api = confirmPeerContactReadWrites({ markRead: () => read.promise, markUnread: unread }, {
    userId: "reader", getLoader: () => loader, getData: () => globalData,
    setData: (apply) => { globalData = apply(globalData); }, isCurrent: () => true,
  });
  const view = show(api);
  await act(async () => {});
  let accepted;
  act(() => { accepted = view.result.current.markUnread("chat"); });
  const settled = accepted.then(value => ({ value }), error => ({ error }));
  view.unmount();
  await act(async () => { read.resolve({ unreadCount: 0 }); });
  expect((await settled).value).toBe("marked");
  expect(unread).toHaveBeenCalledWith("chat");
  expect(globalData.peerContact.conversations[0].unreadCount).toBe(1);
  expect(view.onChange).not.toHaveBeenCalled();
});

it("keeps an earlier unread ahead of a later Catch up read after remount and token refresh", async () => {
  const pending = deferred();
  const reads = new Map();
  let globalData = { member: { id: "reader" }, peerContact: { conversations: [chat] } };
  const loader = { confirmProjection: vi.fn() };
  const options = { userId: "reader", reads, getLoader: () => loader, getData: () => globalData,
    setData: (apply) => { globalData = apply(globalData); }, isCurrent: () => true };
  const earlier = show(confirmPeerContactReadWrites({ markUnread: () => pending.promise }, options), { conversation: null });
  const unread = earlier.result.current.markUnread("chat");
  await act(async () => {});
  earlier.unmount();
  const markRead = vi.fn().mockResolvedValue({ unreadCount: 0 });
  const later = show(confirmPeerContactReadWrites({ markRead }, options), { conversation: null });
  const read = later.result.current.markRead("chat");
  try {
    await act(async () => {});
    expect(markRead).not.toHaveBeenCalled();
  } finally {
    await act(async () => { pending.resolve({ unreadCount: 1 }); await unread; await read; });
  }
  expect(markRead).toHaveBeenCalledTimes(1);
  expect(globalData.peerContact.conversations[0].unreadCount).toBe(0);
  expect(later.workspace.conversations[0].unreadCount).toBe(0);
});

it("retires a completed unread after switching directly to another peer", async () => {
  const unread = deferred();
  const markRead = vi.fn().mockResolvedValue({ unreadCount: 0 });
  const a = { ...chat, unreadCount: 0 };
  const b = { ...a, id: "other" };
  let workspace = { conversations: [a, b] };
  const common = { memberId: "reader", api: { markRead, markUnread: () => unread.promise },
    onChange: (apply) => { workspace = apply(workspace); } };
  const view = renderHook((props) => usePeerReadState(props), { initialProps: { ...common, workspace, conversation: a } });
  let accepted;
  act(() => { accepted = view.result.current.markUnread("chat"); });
  view.rerender({ ...common, workspace, conversation: b });
  await act(async () => { unread.resolve({ unreadCount: 1 }); await accepted; });
  expect(markRead).not.toHaveBeenCalled();
  view.rerender({ ...common, workspace, conversation: workspace.conversations[0] });
  await act(async () => {});
  expect(markRead).toHaveBeenCalledWith("chat");
});

it("keeps a pending unread suppressed across token refresh and peer switches, then reads on reopening", async () => {
  const unread = deferred();
  const markRead = vi.fn().mockResolvedValue({ unreadCount: 0 });
  const readStateScope = new Map();
  const a = { ...chat, unreadCount: 0 };
  const b = { ...a, id: "other" };
  let workspace = { conversations: [a, b] };
  const common = { memberId: "reader", onChange: (apply) => { workspace = apply(workspace); } };
  const api = { readStateScope, markRead, markUnread: () => unread.promise };
  const view = renderHook((props) => usePeerReadState(props), { initialProps: { ...common, api, workspace, conversation: a } });
  let accepted;
  act(() => { accepted = view.result.current.markUnread("chat"); });
  const refreshedApi = { ...api };
  view.rerender({ ...common, api: refreshedApi, workspace, conversation: b });
  view.rerender({ ...common, api: refreshedApi, workspace, conversation: chat });
  await act(async () => {});
  expect(markRead).not.toHaveBeenCalled();
  await act(async () => { unread.resolve({ unreadCount: 1 }); await accepted; });
  expect(workspace.conversations[0].unreadCount).toBe(1);
  await expect(view.result.current.markRead("chat")).rejects.toThrow("Read state unavailable");
  view.rerender({ ...common, api: refreshedApi, workspace, conversation: b });
  view.rerender({ ...common, api: refreshedApi, workspace, conversation: workspace.conversations[0] });
  await act(async () => {});
  expect(markRead).toHaveBeenCalledTimes(1);
});

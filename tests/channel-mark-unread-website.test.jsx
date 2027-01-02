import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { confirmedSpaceUnreadProjection, loadChannelUnreadTarget, markChannelUnread } from "../src/features/messaging/channelUnread.js";
import { ChannelMarkUnread } from "../src/features/messaging/ChannelMarkUnread.jsx";

// #15989: whose posts are left out is asked first; here nobody is blocked.
const nobodyBlocked = async () => ({ data: null, error: null });

afterEach(() => { cleanup(); window.history.replaceState({}, "", "/m"); });
function open({ lang = "en", alt = false, onUnreadSpace = vi.fn().mockResolvedValue("marked"), targetThread = "thread-1" } = {}) {
  window.history.replaceState({}, "", "/m/organize?thread=thread-1");
  const thread = { id: "thread-1", space_id: "space-1", title: "Shift discussion", kind: "issue", status: "open", posts: [] };
  const target = { id: "latest", thread_id: targetThread, created_at: "2026-12-11T12:00:00Z" };
  const query = new Proxy({}, { get: (_obj, key) => key === "then" ? (resolve) => Promise.resolve({ data: [target], error: null }).then(resolve) : () => query });
  const client = { from: vi.fn(() => query), rpc: nobodyBlocked };
  const data = { member: { id: "member-1" }, roles: [], conversations: [], broadcasts: [], product: { spaces: [{ id: "space-1", name: "Workplace", threads: [thread] }] } };
  render(<LanguageProvider lang={lang}><ProductHubView data={data} alt={alt} connectionClient={client} onUnreadSpace={onUnreadSpace} onReadSpace={vi.fn()} onSendPost={vi.fn()} /></LanguageProvider>);
  return { onUnreadSpace };
}
it.each([["en", false], ["es", true]])("offers the header action and closes only after the write lands (%s, alt %s)", async (lang, alt) => {
  let finish;
  const onUnreadSpace = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  open({ lang, alt, onUnreadSpace });
  const button = await screen.findByRole("button", { name: catalogue[lang]["markUnread.button"] });
  fireEvent.click(button);
  expect(screen.getByRole("dialog", { name: "Shift discussion" })).toBeInTheDocument();
  await act(async () => finish("marked"));
  expect(onUnreadSpace).toHaveBeenCalledWith("space-1", expect.objectContaining({ thread_id: "thread-1" }));
  expect(screen.queryByRole("dialog", { name: "Shift discussion" })).toBeNull();
});
it("keeps the conversation open and explains a refused write", async () => {
  open({ onUnreadSpace: vi.fn().mockRejectedValue(new Error("refused")) });
  fireEvent.click(await screen.findByRole("button", { name: "Mark as unread" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(catalogue.en["markUnread.failed"]);
  expect(screen.getByRole("dialog", { name: "Shift discussion" })).toBeInTheDocument();
});
it("does not offer marking a different thread unread", async () => {
  open({ targetThread: "another-thread" });
  await act(async () => {});
  expect(screen.queryByRole("button", { name: "Mark as unread" })).toBeNull();
});

it("confirms the unread count without restoring a space removed by an access read", () => {
  const apply = confirmedSpaceUnreadProjection("space-1", "thread-1");
  const current = { product: { spaces: [{ id: "space-1", threads: [{ id: "thread-1", unreadCount: 0 }, { id: "other", unreadCount: 2 }] }] } };
  expect(apply(current).product.spaces[0].threads.map(row => row.unreadCount)).toEqual([1, 2]);
  expect(apply({ product: { spaces: [] } }).product.spaces).toEqual([]);
});

it("asks for the latest authorized post outside the window, including removed authors, and propagates refusals", async () => {
  const calls = [];
  const query = new Proxy({}, { get: (_obj, key) => key === "then" ? (resolve) => Promise.resolve({ data: [], error: null }).then(resolve) : (...args) => { calls.push([key, ...args]); return query; } });
  expect(await loadChannelUnreadTarget({ from: () => query, rpc: nobodyBlocked }, "space-1", "member-1")).toBeNull();
  expect(calls).toContainEqual(["eq", "chapter_threads.space_id", "space-1"]);
  expect(calls).toContainEqual(["or", 'author_id.is.null,author_id.neq."member-1"']);
  expect(calls).toContainEqual(["limit", 1]);
  const rpc = vi.fn().mockResolvedValue({ error: { code: "42501" } });
  await expect(markChannelUnread({ rpc }, "space-1")).rejects.toEqual({ code: "42501" });
  expect(rpc).toHaveBeenCalledWith("mark_chapter_space_unread_top_level", { p_space_id: "space-1" });
});

it.each([["en", false, false], ["es", true, false], ["en", true, true], ["es", false, true]])("retains a pending channel action across same-thread callback refresh (%s, alt %s, failure %s)", async (lang, alt, fail) => {
  let settle;
  const pending = new Promise((resolve, reject) => { settle = fail ? reject : resolve; });
  const handler = vi.fn(() => pending);
  const target = { id: "latest", thread_id: "thread-1", created_at: "2026-12-11T12:00:00Z" };
  const query = new Proxy({}, { get: (_obj, key) => key === "then" ? resolve => Promise.resolve({ data: [target], error: null }).then(resolve) : () => query });
  const client = { from: vi.fn(() => query), rpc: nobodyBlocked };
  const data = { member: { id: "member-1" }, roles: [], conversations: [], broadcasts: [], product: { spaces: [{ id: "space-1", name: "Workplace", threads: [{ id: "thread-1", space_id: "space-1", title: "Shift discussion", kind: "issue", status: "open", posts: [] }] }] } };
  const view = onUnreadSpace => <LanguageProvider lang={lang}><ProductHubView data={data} alt={alt} connectionClient={client} onUnreadSpace={onUnreadSpace} onReadSpace={vi.fn()} onSendPost={vi.fn()} /></LanguageProvider>;
  window.history.replaceState({}, "", "/m/organize?thread=thread-1");
  const rendered = render(view((...args) => handler(...args)));
  fireEvent.click(await screen.findByRole("button", { name: catalogue[lang]["markUnread.button"] }));
  // App's confirmation update replaces this callback before its refresh settles.
  rendered.rerender(view((...args) => handler(...args)));
  await act(async () => {});
  await act(async () => settle(fail ? new Error("refused") : "marked"));
  if (fail) {
    expect(await screen.findByRole("alert")).toHaveTextContent(catalogue[lang]["markUnread.failed"]);
    expect(screen.getByRole("dialog", { name: "Shift discussion" })).toBeInTheDocument();
  } else expect(screen.queryByRole("dialog", { name: "Shift discussion" })).toBeNull();
});

it.each(["viewer", "thread", "client"])("does not deliver an old channel action to a departed %s scope", async change => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const query = new Proxy({}, { get: (_obj, key) => key === "then" ? resolve => Promise.resolve({ data: [{ thread_id: "thread-1" }], error: null }).then(resolve) : () => query });
  const client = { from: () => query, rpc: nobodyBlocked };
  const done = vi.fn();
  const props = { client, viewerId: "a", thread: { id: "thread-1", space_id: "space-1" }, onMarkUnread: () => pending, onMarked: done };
  const node = value => <LanguageProvider lang="en"><ChannelMarkUnread {...value} /></LanguageProvider>;
  const view = render(node(props));
  fireEvent.click(await screen.findByRole("button", { name: "Mark as unread" }));
  view.rerender(node({ ...props, ...(change === "viewer" ? { viewerId: "b" } : change === "client" ? { client: { from: () => query, rpc: nobodyBlocked } } : { thread: { id: "other", space_id: "space-1" } }) }));
  await act(async () => finish("marked"));
  expect(done).not.toHaveBeenCalled();
});

it.each([false, true])("keeps completion feedback while an eligibility refresh removes the target (failure %s)", async fail => {
  let finish;
  const pending = new Promise((resolve, reject) => { finish = fail ? reject : resolve; });
  let row = { thread_id: "thread-1" };
  const query = new Proxy({}, { get: (_obj, key) => key === "then" ? resolve => Promise.resolve({ data: [row], error: null }).then(resolve) : () => query });
  const client = { from: vi.fn(() => query), rpc: nobodyBlocked };
  const done = vi.fn();
  const props = { client, viewerId: "a", thread: { id: "thread-1", space_id: "space-1" }, onMarkUnread: () => pending, onMarked: done };
  const node = refreshToken => <LanguageProvider lang="en"><ChannelMarkUnread {...props} refreshToken={refreshToken} /></LanguageProvider>;
  const view = render(node(1));
  fireEvent.click(await screen.findByRole("button", { name: "Mark as unread" }));
  row = { thread_id: "another-thread" };
  view.rerender(node(2));
  await act(async () => {});
  expect(client.from).toHaveBeenCalledTimes(2);
  await act(async () => finish(fail ? new Error("refused") : "marked"));
  if (fail) expect(await screen.findByRole("alert")).toHaveTextContent(catalogue.en["markUnread.failed"]);
  else expect(done).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "Mark as unread" })).toBeNull();
});

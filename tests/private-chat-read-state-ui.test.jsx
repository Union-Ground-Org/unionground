import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { markPeerConversationRead, markPeerConversationUnread } from "../src/lib/memberApi.js";
import { memberInboxUnreadItems } from "../src/features/messaging/memberInboxUnreadItems.js";
import { catchUpQueue, catchUpTarget } from "../src/features/messaging/catchUp.js";
import { catalogue } from "../src/lib/i18n.js";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { confirmPeerContactReadWrites } from "../src/features/messaging/confirmedPeerReadState.js";

// #13650 REQ-UG-PRIVATE-CHATS-READ-STATE-20261209: a private
// two-person chat counts as unread from the server's unreadCount, and opening
// it marks it read for the reader on every device. Nothing tells the other
// person it was read (no read receipts).
const conversation = (unreadCount) => ({
  id: "peer-1", peerName: "Alex Rivera", peerInitials: "AR", state: "open", updatedAt: "2026-12-09T13:00:00Z", unreadCount,
  messages: [
    { id: "m1", sentByMe: true, body: "Are you at the meeting?", createdAt: "2026-12-09T12:00:00Z" },
    { id: "m2", sentByMe: false, body: "On my way", createdAt: "2026-12-09T12:30:00Z", unread: true },
    { id: "m3", sentByMe: false, body: "Two minutes", createdAt: "2026-12-09T13:00:00Z", unread: true },
  ],
});
const data = (unreadCount) => ({
  member: { id: "member-1" },
  conversations: [],
  broadcasts: [],
  product: { spaces: [], documents: [] },
  peerContact: { available: true, canRequest: false, code: "", incoming: [], outgoing: [], conversations: [conversation(unreadCount)] },
});

function show(unreadCount, markRead, { lang = "en", markUnread, alt = false, desktop = true, contacts = true } = {}) {
  let current = data(unreadCount);
  const loader = { confirmProjection: vi.fn() };
  const peerContactApi = confirmPeerContactReadWrites({ request: vi.fn(), respond: vi.fn(), send: vi.fn(), markRead, markUnread }, {
    userId: current.member.id, getLoader: () => loader, getData: () => current,
    setData: (apply) => { current = apply(current); }, isCurrent: () => true,
  });
  const onPeerContactChange = vi.fn();
  render(<LanguageProvider lang={lang}>
    <MessagesView data={data(unreadCount)} desktop={desktop} alt={alt} onCatchUpRead={vi.fn()} onSendMessage={vi.fn()} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()}
      peerContactApi={peerContactApi} onPeerContactChange={onPeerContactChange} />
  </LanguageProvider>);
  for (const more of screen.queryAllByRole("button", { name: /^(More in|Más en) / })) fireEvent.click(more);
  if (contacts) fireEvent.click(screen.getByRole("button", { name: /^Contacts|^Contactos/ }));
  return { peerContactApi, onPeerContactChange };
}

afterEach(cleanup);

describe("a private chat's unread count", () => {
  it("counts the server's unread messages as direct unread, and nothing for an older server", () => {
    expect(memberInboxUnreadItems(data(2)).peers.map((row) => row.unread)).toEqual([2]);
    const older = data(undefined);
    delete older.peerContact.conversations[0].unreadCount;
    expect(memberInboxUnreadItems(older).peers.map((row) => row.unread)).toEqual([0]);
  });

  it("marks the chat read when it opens, then clears its count", async () => {
    const markRead = vi.fn().mockResolvedValue({ unreadCount: 0 });
    const { onPeerContactChange } = show(2, markRead);
    expect(markRead).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Alex Rivera/ }));
    await waitFor(() => expect(markRead).toHaveBeenCalledWith("peer-1"));
    await waitFor(() => expect(onPeerContactChange).toHaveBeenCalled());
    const published = onPeerContactChange.mock.calls.at(-1)[0].conversations[0];
    expect(published.unreadCount).toBe(0);
    expect(published.messages.some((message) => message.unread)).toBe(false);
    expect(markRead).toHaveBeenCalledTimes(1);
  });

  it("does not mark a chat with nothing unread", async () => {
    const markRead = vi.fn().mockResolvedValue({ unreadCount: 0 });
    show(0, markRead);
    fireEvent.click(screen.getByRole("button", { name: /Alex Rivera/ }));
    await screen.findByLabelText("Write a private message to a coworker…");
    expect(markRead).not.toHaveBeenCalled();
  });

  it("keeps the count when marking fails", async () => {
    const markRead = vi.fn().mockRejectedValue(Object.assign(new Error("message unavailable"), { code: "22023" }));
    const { onPeerContactChange } = show(2, markRead);
    fireEvent.click(screen.getByRole("button", { name: /Alex Rivera/ }));
    await waitFor(() => expect(markRead).toHaveBeenCalledWith("peer-1"));
    await Promise.resolve();
    expect(onPeerContactChange.mock.calls.every(([next]) => next?.conversations?.[0]?.unreadCount !== 0)).toBe(true);
  });
});

describe("the website's read call", () => {
  it("sends only the conversation id", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { unreadCount: 0 }, error: null });
    await expect(markPeerConversationRead({ rpc }, "peer-1")).resolves.toEqual({ unreadCount: 0 });
    expect(rpc).toHaveBeenCalledWith("mark_peer_conversation_read", { p_conversation_id: "peer-1" });
  });
});


describe("private chats in Catch up and Mark as unread", () => {
  it("includes a private chat, with its own write target, but no read chat", () => {
    const cards = catchUpQueue([{ key: "peer-1", sourceType: "peer", unread: 2, source: { id: "peer-1" } },
      { key: "peer-2", sourceType: "peer", unread: 0, source: { id: "peer-2" } }]);
    expect(cards).toHaveLength(1);
    expect(catchUpTarget(cards[0])).toEqual({ kind: "peer", id: "peer-1" });
  });

  it.each(["en", "es"])("marks a private chat unread from its header and returns to the inbox (%s)", async (lang) => {
    const markUnread = vi.fn().mockResolvedValue({ unreadCount: 1 });
    const { onPeerContactChange } = show(0, vi.fn(), { lang, markUnread });
    fireEvent.click(screen.getByRole("button", { name: /Alex Rivera/ }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["markUnread.button"] })); });
    expect(markUnread).toHaveBeenCalledWith("peer-1");
    expect(screen.queryByLabelText(catalogue[lang]["inbox.peerComposer"])).toBeNull();
    expect(onPeerContactChange.mock.calls.at(-1)[0].conversations[0].unreadCount).toBe(1);
    expect(screen.getByRole("button", { name: new RegExp(`^${catalogue[lang]["catchUp.button"]}`) })).toHaveTextContent("1");
  });

  it("waits for an opening read before marking unread, so a late read cannot undo it", async () => {
    let finish;
    const markRead = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const markUnread = vi.fn().mockResolvedValue({ unreadCount: 1 });
    const { onPeerContactChange } = show(2, markRead, { markUnread });
    fireEvent.click(screen.getByRole("button", { name: /Alex Rivera/ }));
    await waitFor(() => expect(markRead).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: catalogue.en["markUnread.button"] }));
    expect(markUnread).not.toHaveBeenCalled();
    await act(async () => { finish({ unreadCount: 0 }); });
    await waitFor(() => expect(markUnread).toHaveBeenCalledTimes(1));
    expect(onPeerContactChange.mock.calls.at(-1)[0].conversations[0].unreadCount).toBe(1);
    expect(markRead).toHaveBeenCalledTimes(1);
  });

  it.each(["en", "es"])("keeps the chat open and reports a refused unread mark (%s)", async (lang) => {
    const markUnread = vi.fn().mockRejectedValue(new Error("refused"));
    show(0, vi.fn(), { lang, markUnread });
    fireEvent.click(screen.getByRole("button", { name: /Alex Rivera/ }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["markUnread.button"] })); });
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue[lang]["markUnread.failed"]);
    expect(screen.getByLabelText(catalogue[lang]["inbox.peerComposer"])).toBeInTheDocument();
  });

  it("reports when there is no inbound message to mark", async () => {
    show(0, vi.fn(), { markUnread: vi.fn().mockResolvedValue({ unreadCount: 0 }) });
    fireEvent.click(screen.getByRole("button", { name: /Alex Rivera/ }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: catalogue.en["markUnread.button"] })); });
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["markUnread.nothing"]);
  });

  it("sends the unread write through its RPC and propagates refusals", async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: { unreadCount: 1 }, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: "42501", message: "refused" } });
    await expect(markPeerConversationUnread({ rpc }, "peer-1")).resolves.toEqual({ unreadCount: 1 });
    expect(rpc).toHaveBeenCalledWith("mark_peer_conversation_unread", { p_conversation_id: "peer-1" });
    await expect(markPeerConversationUnread({ rpc }, "peer-1")).rejects.toThrow();
  });
});


it.each(["en", "es"])("reads a private chat from Catch up, and Keep unread writes nothing (%s)", async (lang) => {
  const words = catalogue[lang];
  const markRead = vi.fn().mockResolvedValue({ unreadCount: 0 });
  const { onPeerContactChange } = show(2, markRead, { lang, contacts: false });
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${words["catchUp.button"]}`) }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: words["catchUp.keepUnread"] })); });
  expect(markRead).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: words["catchUp.back"] }));
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${words["catchUp.button"]}`) }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: words["catchUp.markRead"] })); });
  expect(markRead).toHaveBeenCalledWith("peer-1");
  expect(onPeerContactChange.mock.calls.at(-1)[0].conversations[0].unreadCount).toBe(0);
  expect(screen.getByText(words["catchUp.doneTitle"])).toBeInTheDocument();
});

it("keeps a refused private-chat Catch up card and its count", async () => {
  const markRead = vi.fn().mockRejectedValue(new Error("refused"));
  const { onPeerContactChange } = show(2, markRead, { contacts: false });
  fireEvent.click(screen.getByRole("button", { name: /^Catch up/ }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: catalogue.en["catchUp.markRead"] })); });
  expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["catchUp.failed"]);
  expect(onPeerContactChange).not.toHaveBeenCalled();
});

it.each([{ alt: true }, { desktop: false }])("offers the private-chat unread action in the other web layouts (%o)", async (layout) => {
  const markUnread = vi.fn().mockResolvedValue({ unreadCount: 1 });
  show(0, vi.fn(), { ...layout, markUnread });
  fireEvent.click(screen.getByRole("button", { name: /Alex Rivera/ }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: catalogue.en["markUnread.button"] })); });
  expect(markUnread).toHaveBeenCalledWith("peer-1");
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { endMessageDraftSession, forgetOtherMembersDrafts, messageDraftKey, readMessageDraft, writeMessageDraft } from "../src/lib/messageDrafts.js";
import { clearDeviceParityState, deviceParitySnapshot } from "../src/lib/deviceParity.js";
import { sanitizePeerContactProjection } from "../src/lib/peerContactBridge.js";

// BUG-UG-MESSAGES-UNSENT-REPLY-LOST-ON-LEAVING-CONVERSATION-20261201
// (#11150): a notice that lands on a Messages filter (a task reminder opens
// ?filter=reminder) shows that filtered list: it closes the open reader,
// clears the search and closes the alternate shell's Details, and the
// reader's unsent reply is still there when its conversation opens again.

const data = {
  member: { id: "member-1" },
  conversations: [{
    id: "conv-1", sender: "Chapter steward", preview: "Preview of private thread", messages: [{
      id: "post-1", sender_kind: "steward", sender_name: "Chapter steward",
      body: "Text belonging to the prior private thread",
      created_at: "2026-11-29T10:00:00.000Z",
    }],
  }],
  broadcasts: [],
  peerContact: { available: true, incoming: [], conversations: [{ id: "peer-1", peerName: "Alex Rivera", peerInitials: "AR", messages: [], updatedAt: "2026-11-29T10:00:00.000Z" }] },
  product: { spaces: [] },
};

const reminderNotice = { id: "n-1", kind: "general", copy_key: "workflow.reminder.task",
  title: "Reminder for the safety walk", body: "Reminder for the safety walk. Open Reminders for details.", created_at: "2026-11-29T11:00:00.000Z" };

function Workspace({ alt, peerContactApi, notice = reminderNotice }) {
  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState(null);
  return <LanguageProvider lang="en">
    <button type="button" onClick={() => setOpen(true)}>Show notices</button>
    <MessagesView alt={alt} desktop data={data} peerContactApi={peerContactApi} onReadConversation={vi.fn()} notificationOpenIntent={intent} />
    {open && <NotificationsDialog
      notifications={[notice]}
      chapterId="ch1"
      onClose={() => setOpen(false)}
      onReadAll={vi.fn()}
      onOpenDestination={({ path }) => {
        window.history.pushState({}, "", path);
        setOpen(false);
        setIntent((previous) => ({ path, id: (previous?.id ?? 0) + 1 }));
      }}
    />}
  </LanguageProvider>;
}

afterEach(() => {
  cleanup();
  forgetOtherMembersDrafts("no-member");
  clearDeviceParityState();
  window.history.replaceState({}, "", "/");
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function openNotice() {
  fireEvent.click(screen.getByRole("button", { name: "Show notices" }));
  fireEvent.click(screen.getByRole("button", { name: /Reminder for the safety walk/ }));
  expect(window.location.search).toBe("?filter=reminder");
}

function reopen(name) {
  fireEvent.click(screen.getByRole("button", { name: /^All/i }));
  fireEvent.click(screen.getByRole("button", { name }));
}

const readers = [
  ["steward", { name: /Campaign committee member/, placeholder: "Write a message…" }],
  ["two-person", { name: /Alex Rivera/, placeholder: "Private message…" }],
];

describe.each([false, true])("switching conversations in website Messages (alt=%s)", (alt) => {
  const search = (value) => fireEvent.change(screen.getByPlaceholderText("Search people & threads…"), { target: { value } });
  const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
  const field = (index) => screen.queryByPlaceholderText(readers[index][1].placeholder);

  it("requires a choice before reading a match, and keeps both drafts with their recipients", async () => {
    const read = vi.fn();
    render(<MessagesView alt={alt} desktop data={data} onReadConversation={read} />);
    click(/Alex Rivera/);
    fireEvent.change(field(1), { target: { value: "Only for Alex" } });
    search("  ALEX ");
    expect(field(1)).toHaveValue("Only for Alex");
    search("committee");
    expect(field(1)).toBeNull();
    expect(field(0)).toBeNull();
    expect(screen.getByText("Reply paused")).toBeVisible();
    await act(async () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
    expect(read).not.toHaveBeenCalled();
    click(/Campaign committee member/);
    expect(field(0)).toHaveValue("");
    fireEvent.change(field(0), { target: { value: "Steward only" } });
    click("Resume draft for Alex Rivera");
    expect(field(1)).toHaveValue("Only for Alex");
    expect(field(1)).toHaveFocus();
    expect(screen.getByPlaceholderText("Search people & threads…")).toHaveValue("");
    click(/Campaign committee member/);
    expect(field(0)).toHaveValue("Steward only");
  });

  it("does not reopen on clearing a filter or advertise an empty reply as a draft", () => {
    render(<Workspace alt={alt} />);
    click(/Campaign committee member/);
    click(/^Tasks/);
    expect(field(0)).toBeNull();
    click(/^All/);
    expect(field(0)).toBeNull();
    click(/^Return to Campaign committee member/i);
    expect(field(0)).toHaveValue("");
  });

  it("checks access again before restoring a linked draft outside the loaded inbox", async () => {
    window.history.replaceState({}, "", "/m/messages?conversation=older&message=post-1");
    const response = { conversation: { ...data.conversations[0], id: "older" } };
    const next = Promise.withResolvers();
    const loadSourceLanding = vi.fn().mockResolvedValueOnce(response).mockReturnValueOnce(next.promise);
    render(<MessagesView alt={alt} desktop data={data} messagingApi={{ loadSourceLanding }} />);
    const input = await screen.findByPlaceholderText(readers[0][1].placeholder);
    fireEvent.change(input, { target: { value: "Only for the older thread" } });
    search("Alex");
    click("Return to conversation");
    expect(field(0)).toBeNull();
    expect(loadSourceLanding).toHaveBeenLastCalledWith({ conversationId: "older", messageId: "post-1" });
    await act(async () => next.resolve(response));
    expect(field(0)).toHaveValue("Only for the older thread");
  });

  it("offers an explicit return to a link the search interrupted, checks access again, and leaves the draft on a refusal (#15180)", async () => {
    window.history.replaceState({}, "", "/m/messages?conversation=older&message=post-1");
    const key = messageDraftKey("member-1", "steward", "older");
    writeMessageDraft(key, "Kept for the older thread");
    const first = Promise.withResolvers();
    const refused = Object.assign(new Error("denied"), { status: 403 });
    const loadSourceLanding = vi.fn().mockReturnValueOnce(first.promise).mockRejectedValueOnce(refused);
    render(<MessagesView alt={alt} desktop data={data} messagingApi={{ loadSourceLanding }} />);
    await act(async () => {});
    expect(loadSourceLanding).toHaveBeenCalledTimes(1);
    search("Alex");
    await act(async () => first.resolve({ conversation: { ...data.conversations[0], id: "older" } }));
    // The interrupted link never opens on its own.
    expect(field(0)).toBeNull();
    expect(loadSourceLanding).toHaveBeenCalledTimes(1);
    click("Return to conversation");
    expect(loadSourceLanding).toHaveBeenLastCalledWith({ conversationId: "older", messageId: "post-1" });
    await act(async () => {});
    expect(screen.getByText("That message is no longer available, or you no longer have access to it.")).toBeVisible();
    expect(field(0)).toBeNull();
    expect(readMessageDraft(key)).toBe("Kept for the older thread");
  });

  it("reads the two-person list afresh on Return after a failed refresh the search cleared (#15180 review P1)", async () => {
    window.history.replaceState({}, "", "/m/messages?peerConversation=peer-x");
    const fresh = { available: true, canRequest: false, code: "", incoming: [], outgoing: [], conversations: [
      ...data.peerContact.conversations,
      { id: "peer-x", peerName: "Sam Ortiz", peerInitials: "SO", messages: [], updatedAt: "2026-11-29T11:00:00.000Z" },
    ] };
    const list = vi.fn(async () => fresh);
    const page = (peerContact) => <MessagesView alt={alt} desktop data={{ ...data, peerContact }} peerContactApi={{ list, send: vi.fn() }} onReadConversation={vi.fn()} />;
    const view = render(page(data.peerContact));
    view.rerender(page({ available: false }));
    expect(screen.getByText("The linked message could not be loaded.")).toBeVisible();
    search("committee");
    expect(screen.queryByText("The linked message could not be loaded.")).toBeNull();
    click("Return to conversation");
    expect(await screen.findByPlaceholderText(readers[1][1].placeholder)).toBeVisible();
    expect(list).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("Sam Ortiz");
  });

  it("still lands on the linked message when its conversation row loads while the reply is paused (#15180 review P2)", async () => {
    window.history.replaceState({}, "", "/m/messages?conversation=older&message=post-9");
    const confirmed = Promise.withResolvers();
    const loadSourceLanding = vi.fn().mockReturnValueOnce(new Promise(() => {})).mockReturnValueOnce(confirmed.promise);
    const read = vi.fn();
    const page = (conversations) => <MessagesView alt={alt} desktop data={{ ...data, conversations }} messagingApi={{ loadSourceLanding }} onReadConversation={read} />;
    const view = render(page(data.conversations));
    await act(async () => {});
    expect(loadSourceLanding).toHaveBeenCalledTimes(1);
    search("Alex");
    view.rerender(page([...data.conversations, { id: "older", sender: "Older steward", preview: "Earlier", messages: [] }]));
    click(/^Return to/);
    expect(loadSourceLanding).toHaveBeenCalledTimes(2);
    expect(loadSourceLanding).toHaveBeenLastCalledWith({ conversationId: "older", messageId: "post-9" });
    // #15273: the loaded row is acknowledged as read only once its exact
    // message is confirmed, as a Later open is.
    await act(async () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
    expect(read).not.toHaveBeenCalled();
    await act(async () => confirmed.resolve({ message: { id: "post-9", sender_kind: "steward", sender_name: "Older steward", body: "Older message", created_at: "2026-11-01T10:00:00.000Z" } }));
    await act(async () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
    expect(read).toHaveBeenCalledExactlyOnceWith("older");
  });

  // #15273 (with #15278): a landing's read receipt goes only for a confirmed
  // message, once per opening, for the reader who opened it.
  it("sends no read receipt for a link to a loaded conversation whose exact message is refused (#15273)", async () => {
    window.history.replaceState({}, "", "/m/messages?conversation=conv-1&message=old-1");
    const refused = Object.assign(new Error("denied"), { status: 403 });
    const loadSourceLanding = vi.fn().mockRejectedValue(refused);
    const read = vi.fn();
    render(<MessagesView alt={alt} desktop data={data} messagingApi={{ loadSourceLanding }} onReadConversation={read} />);
    await act(async () => {});
    await act(async () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
    expect(loadSourceLanding).toHaveBeenCalledWith({ conversationId: "conv-1", messageId: "old-1" });
    expect(screen.getByText("That message is no longer available, or you no longer have access to it.")).toBeVisible();
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps the first opening's receipt when a second opening of the same saved message is refused (#15273)", async () => {
    const held = [];
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { held.push(callback); return held.length; });
    const refused = Object.assign(new Error("denied"), { status: 403 });
    const saved = { id: "save-9", status: "in_progress", savedAt: "2026-12-10T10:00:00Z", sourceKind: "private", messageId: "post-9", targetId: "conv-1",
      author: "Dana R.", place: "Steward conversation", sentAt: "2026-12-10T09:00:00Z", firstLine: "Saved older steward line", firstLineEs: null };
    const message9 = { id: "post-9", sender_kind: "steward", sender_name: "Chapter steward", body: "Saved older steward line", created_at: "2026-12-10T09:00:00.000Z" };
    const messagingApi = {
      pollScope: "member-1", loadSourceLanding: vi.fn().mockResolvedValueOnce({ message: message9 }).mockRejectedValueOnce(refused),
      listLater: vi.fn(async () => ({ items: [saved], next: null, counts: { inProgress: 1, archived: 0, completed: 0 } })),
      setLaterStatus: vi.fn(), removeLaterItem: vi.fn(async () => ({ removed: false })),
    };
    const read = vi.fn();
    try {
      render(<MessagesView alt={alt} desktop data={data} messagingApi={messagingApi} onReadConversation={read} />);
      click(/^Later/);
      await screen.findAllByRole("button", { name: /Saved older steward line/ });
      fireEvent.click(document.querySelector(".inbox-later__open"));
      await act(async () => {});
      // Confirmed; its receipt waits for paint. The same saved message is opened again and refused.
      fireEvent.click(document.querySelector(".inbox-later__open"));
      await act(async () => {});
      expect(messagingApi.loadSourceLanding).toHaveBeenCalledTimes(2);
      await act(async () => { for (const callback of held.splice(0)) callback(0); await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(read).toHaveBeenCalledExactlyOnceWith("conv-1");
    } finally {
      frame.mockRestore();
    }
  });

  it("honours the refusal of a link that replaces a pending lookup of the same message (#15273)", async () => {
    const refused = Object.assign(new Error("denied"), { status: 403 });
    const loadSourceLanding = vi.fn().mockReturnValueOnce(new Promise(() => {})).mockRejectedValueOnce(refused);
    const read = vi.fn();
    window.history.replaceState({}, "", "/m/messages?conversation=conv-1&message=old-1");
    const page = (intent = null) => <MessagesView alt={alt} desktop data={data} messagingApi={{ loadSourceLanding }} onReadConversation={read} notificationOpenIntent={intent} />;
    const view = render(page());
    await act(async () => {});
    view.rerender(page({ path: "/m/messages?conversation=conv-1&message=old-1", id: 2 }));
    await act(async () => {});
    expect(loadSourceLanding).toHaveBeenCalledTimes(2);
    expect(screen.getByText("That message is no longer available, or you no longer have access to it.")).toBeVisible();
    expect(read).not.toHaveBeenCalled();
  });

  it("drops a held receipt when the reader leaves the conversation before its message is confirmed (#15273 review P1)", async () => {
    window.history.replaceState({}, "", "/m/messages?conversation=conv-1&message=old-1");
    const lookup = Promise.withResolvers();
    const loadSourceLanding = vi.fn().mockReturnValueOnce(lookup.promise);
    const read = vi.fn();
    render(<MessagesView alt={alt} desktop={false} data={data} messagingApi={{ loadSourceLanding }} onReadConversation={read} />);
    await act(async () => {});
    expect(loadSourceLanding).toHaveBeenCalledTimes(1);
    // The reader goes Back before the lookup answers (the conversation closes;
    // nothing cancels the lookup).
    if (screen.queryByRole("dialog")) {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    } else {
      fireEvent.click(screen.getAllByRole("button", { name: /^Back/i })[0]);
      await act(async () => {});
    }
    await act(async () => lookup.resolve({ message: { id: "old-1", sender_kind: "steward", sender_name: "Chapter steward", body: "Older linked message", created_at: "2026-11-01T10:00:00.000Z" } }));
    await act(async () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
    expect(read).not.toHaveBeenCalledWith("conv-1");
  });

  it("does not revive a held receipt when the conversation is reopened from a title-only result (#15273 delta review P1)", async () => {
    window.history.replaceState({}, "", "/m/messages?conversation=conv-1&message=old-1");
    const lookup = Promise.withResolvers();
    const loadSourceLanding = vi.fn().mockReturnValueOnce(lookup.promise);
    const read = vi.fn();
    const page = (focus = null) => <MessagesView alt={alt} desktop={false} data={data} focus={focus} messagingApi={{ loadSourceLanding }} onReadConversation={read} />;
    const view = render(page());
    await act(async () => {});
    // Back, then the same conversation again from a search result naming no message.
    if (screen.queryByRole("dialog")) {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    } else {
      fireEvent.click(screen.getAllByRole("button", { name: /^Back/i })[0]);
      await act(async () => {});
    }
    view.rerender(page({ conversationId: "conv-1" }));
    await act(async () => {});
    expect(read).toHaveBeenCalledExactlyOnceWith("conv-1");
    // The original lookup answers late: no second write.
    await act(async () => lookup.resolve({ message: { id: "old-1", sender_kind: "steward", sender_name: "Chapter steward", body: "Older linked message", created_at: "2026-11-01T10:00:00.000Z" } }));
    await act(async () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
    expect(read).toHaveBeenCalledExactlyOnceWith("conv-1");
  });

  it("sends one receipt when a link interrupted by a reminder is opened again and confirmed (#15273 review P2)", async () => {
    window.history.replaceState({}, "", "/m/messages?conversation=conv-1&message=old-1");
    const message = { id: "old-1", sender_kind: "steward", sender_name: "Chapter steward", body: "Older linked message", created_at: "2026-11-01T10:00:00.000Z" };
    const loadSourceLanding = vi.fn().mockReturnValueOnce(new Promise(() => {})).mockResolvedValue({ message });
    const read = vi.fn();
    const page = (intent = null) => <MessagesView alt={alt} desktop data={data} messagingApi={{ loadSourceLanding }} onReadConversation={read} notificationOpenIntent={intent} />;
    const view = render(page());
    await act(async () => {});
    window.history.replaceState({}, "", "/m/messages?filter=reminder");
    view.rerender(page({ path: "/m/messages?filter=reminder", id: 2 }));
    await act(async () => {});
    window.history.replaceState({}, "", "/m/messages?conversation=conv-1&message=old-1");
    view.rerender(page({ path: "/m/messages?conversation=conv-1&message=old-1", id: 3 }));
    await act(async () => {});
    await act(async () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
    expect(read).toHaveBeenCalledExactlyOnceWith("conv-1");
  });

  it("sends none of the previous reader's queued receipts after a reader change (#15273)", async () => {
    const held = [];
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { held.push(callback); return held.length; });
    const reads = { "member-1": vi.fn(), "member-2": vi.fn() };
    const page = (member) => <MessagesView alt={alt} desktop data={{ ...data, member: { id: member } }} onReadConversation={reads[member]} />;
    try {
      const view = render(page("member-1"));
      click(/Campaign committee member/);
      view.rerender(page("member-2"));
      await act(async () => { for (const callback of held.splice(0)) callback(0); await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(reads["member-1"]).not.toHaveBeenCalled();
      expect(reads["member-2"]).not.toHaveBeenCalled();
    } finally {
      frame.mockRestore();
    }
  });

  it("reads the two-person list on Return even when a Later landing was open (#15180 delta review P1)", async () => {
    window.history.replaceState({}, "", "/m/messages?peerConversation=peer-x");
    writeMessageDraft(messageDraftKey("member-1", "peer", "peer-x"), "Kept for Sam");
    const fresh = { available: true, canRequest: false, code: "", incoming: [], outgoing: [], conversations: [
      ...data.peerContact.conversations,
      { id: "peer-x", peerName: "Sam Ortiz", peerInitials: "SO", messages: [], updatedAt: "2026-11-29T11:00:00.000Z" },
    ] };
    const list = vi.fn(async () => fresh);
    const saved = { id: "save-1", status: "in_progress", savedAt: "2026-12-10T10:00:00Z", sourceKind: "private", messageId: "post-1", targetId: "conv-1",
      author: "Dana R.", place: "Steward conversation", sentAt: "2026-12-10T09:00:00Z", firstLine: "Saved steward line", firstLineEs: null };
    const messagingApi = {
      pollScope: "member-1",
      listLater: vi.fn(async () => ({ items: [saved], next: null, counts: { inProgress: 1, archived: 0, completed: 0 } })),
      setLaterStatus: vi.fn(), removeLaterItem: vi.fn(async () => ({ removed: false })),
    };
    const page = (peerContact) => <MessagesView alt={alt} desktop data={{ ...data, peerContact }} messagingApi={messagingApi}
      peerContactApi={{ list, send: vi.fn() }} onReadConversation={vi.fn()} />;
    const view = render(page(data.peerContact));
    view.rerender(page({ available: false }));
    search("committee");
    search("");
    click(/^Later/);
    await screen.findAllByRole("button", { name: /Saved steward line/ });
    fireEvent.click(document.querySelector(".inbox-later__open"));
    click("Return to conversation");
    expect(await screen.findByPlaceholderText(readers[1][1].placeholder)).toHaveValue("Kept for Sam");
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("says the list could not be loaded when Return has no fresh read to make (#15180 delta review P3)", async () => {
    window.history.replaceState({}, "", "/m/messages?peerConversation=peer-x");
    render(<MessagesView alt={alt} desktop data={data} peerContactApi={{ send: vi.fn() }} onReadConversation={vi.fn()} />);
    search("committee");
    click("Return to conversation");
    expect(await screen.findByText("The linked message could not be loaded.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeVisible();
  });

  it("reads the two-person list on Return after a short refresh arrived during the pause (#15180 delta review 2 P1)", async () => {
    window.history.replaceState({}, "", "/m/messages?peerConversation=peer-x");
    const fresh = { available: true, canRequest: false, code: "", incoming: [], outgoing: [], conversations: [
      ...data.peerContact.conversations,
      { id: "peer-x", peerName: "Sam Ortiz", peerInitials: "SO", messages: [], updatedAt: "2026-11-29T11:00:00.000Z" },
    ] };
    const list = vi.fn(async () => fresh);
    const page = (peerContact) => <MessagesView alt={alt} desktop data={{ ...data, peerContact }} peerContactApi={{ list, send: vi.fn() }} onReadConversation={vi.fn()} />;
    const view = render(page(data.peerContact));
    search("committee");
    // A successful refresh that does not carry the linked conversation.
    view.rerender(page({ ...data.peerContact, conversations: [...data.peerContact.conversations] }));
    click("Return to conversation");
    expect(await screen.findByPlaceholderText(readers[1][1].placeholder)).toBeVisible();
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("does not acknowledge a loaded row as read when its linked message is refused on Return (#15180 delta review 2 P2)", async () => {
    window.history.replaceState({}, "", "/m/messages?conversation=older&message=post-9");
    const refused = Object.assign(new Error("denied"), { status: 403 });
    const loadSourceLanding = vi.fn().mockReturnValueOnce(new Promise(() => {})).mockRejectedValueOnce(refused);
    const read = vi.fn();
    const page = (conversations) => <MessagesView alt={alt} desktop data={{ ...data, conversations }} messagingApi={{ loadSourceLanding }} onReadConversation={read} />;
    const view = render(page(data.conversations));
    await act(async () => {});
    search("Alex");
    view.rerender(page([...data.conversations, { id: "older", sender: "Older steward", preview: "Earlier", messages: [] }]));
    click(/^Return to/);
    await act(async () => {});
    expect(screen.getByText("That message is no longer available, or you no longer have access to it.")).toBeVisible();
    await act(async () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
    expect(read).not.toHaveBeenCalledWith("older");
  });

  it("does not open or mark read a pending two-person link after a search that matched the open conversation (#15211)", async () => {
    const sam = { id: "peer-x", peerName: "Sam Ortiz", peerInitials: "SO", unreadCount: 1, updatedAt: "2026-11-29T11:00:00.000Z",
      messages: [{ id: "sam-1", body: "Private note from Sam", sentByMe: false, createdAt: "2026-11-29T11:00:00.000Z" }] };
    const withSam = { available: true, canRequest: false, code: "", incoming: [], outgoing: [], conversations: [...data.peerContact.conversations, sam] };
    const markRead = vi.fn(async () => ({ ok: true }));
    const api = { list: vi.fn(async () => withSam), send: vi.fn(), markRead };
    const page = (peerContact, intent = null) => <MessagesView alt={alt} desktop data={{ ...data, peerContact }} peerContactApi={api}
      onReadConversation={vi.fn()} notificationOpenIntent={intent} />;
    const view = render(page(data.peerContact));
    click(/Alex Rivera/);
    expect(field(1)).toBeVisible();
    // A link to a two-person conversation the loaded list does not carry yet.
    window.history.pushState({}, "", "/m/messages?peerConversation=peer-x");
    view.rerender(page(data.peerContact, { path: "/m/messages?peerConversation=peer-x", id: 1 }));
    search("Alex");
    // The list that carries Sam arrives after the search.
    view.rerender(page(withSam, { path: "/m/messages?peerConversation=peer-x", id: 1 }));
    await act(async () => {});
    expect(screen.queryByText("Private note from Sam")).toBeNull();
    expect(markRead).not.toHaveBeenCalledWith("peer-x");
    // The explicit Return still opens it.
    click("Return to Sam Ortiz");
    expect(await screen.findByPlaceholderText(readers[1][1].placeholder)).toBeVisible();
    expect(document.body.textContent).toContain("Private note from Sam");
  });

  it.each([["settles", true], ["is refused", false]])("keeps an in-flight Mark as unread working when a link to the open conversation arrives and the write %s (#15211 review)", async (_label, succeeds) => {
    const write = Promise.withResolvers();
    const api = { list: vi.fn(async () => data.peerContact), send: vi.fn(), markRead: vi.fn(async () => ({ ok: true })), markUnread: vi.fn(() => write.promise) };
    const page = (intent = null) => <MessagesView alt={alt} desktop data={data} peerContactApi={api} onReadConversation={vi.fn()} notificationOpenIntent={intent} />;
    const view = render(page());
    click(/Alex Rivera/);
    click("Mark as unread");
    expect(api.markUnread).toHaveBeenCalledWith("peer-1");
    // A notification for the conversation already open, before the write settles.
    window.history.pushState({}, "", "/m/messages?peerConversation=peer-1");
    view.rerender(page({ path: "/m/messages?peerConversation=peer-1", id: 1 }));
    expect(field(1)).toBeVisible();
    if (succeeds) {
      await act(async () => write.resolve({ unreadCount: 1 }));
      // Marked as unread: the conversation closes back to Messages.
      expect(field(1)).toBeNull();
    } else {
      await act(async () => write.reject(new Error("offline")));
      expect(screen.getByRole("alert")).toHaveTextContent("This conversation could not be marked as unread");
    }
  });

  it("still sends a manual open's read receipt when a later landing in that conversation is refused (#15212)", async () => {
    const held = [];
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { held.push(callback); return held.length; });
    const refused = Object.assign(new Error("denied"), { status: 403 });
    const saved = { id: "save-9", status: "in_progress", savedAt: "2026-12-10T10:00:00Z", sourceKind: "private", messageId: "post-9", targetId: "conv-1",
      author: "Dana R.", place: "Steward conversation", sentAt: "2026-12-10T09:00:00Z", firstLine: "Saved older steward line", firstLineEs: null };
    const messagingApi = {
      pollScope: "member-1", loadSourceLanding: vi.fn().mockRejectedValue(refused),
      listLater: vi.fn(async () => ({ items: [saved], next: null, counts: { inProgress: 1, archived: 0, completed: 0 } })),
      setLaterStatus: vi.fn(), removeLaterItem: vi.fn(async () => ({ removed: false })),
    };
    const read = vi.fn();
    try {
      render(<MessagesView alt={alt} desktop data={data} messagingApi={messagingApi} onReadConversation={read} />);
      click(/Campaign committee member/);
      click(/^Later/);
      await screen.findAllByRole("button", { name: /Saved older steward line/ });
      fireEvent.click(document.querySelector(".inbox-later__open"));
      await act(async () => {});
      expect(messagingApi.loadSourceLanding).toHaveBeenCalledWith({ conversationId: "conv-1", messageId: "post-9" });
      await act(async () => { for (const callback of held.splice(0)) callback(0); await new Promise((resolve) => setTimeout(resolve, 0)); });
      // #15240: exactly one receipt, the manual open's; the refused Later
      // opening's own receipt is not sent.
      expect(read).toHaveBeenCalledExactlyOnceWith("conv-1");
    } finally {
      frame.mockRestore();
    }
  });

  it("sends no read receipt for a Later opening whose saved message is refused (#15240)", async () => {
    const held = [];
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { held.push(callback); return held.length; });
    const refused = Object.assign(new Error("denied"), { status: 403 });
    const saved = { id: "save-9", status: "in_progress", savedAt: "2026-12-10T10:00:00Z", sourceKind: "private", messageId: "post-9", targetId: "conv-1",
      author: "Dana R.", place: "Steward conversation", sentAt: "2026-12-10T09:00:00Z", firstLine: "Saved older steward line", firstLineEs: null };
    const messagingApi = {
      pollScope: "member-1", loadSourceLanding: vi.fn().mockRejectedValue(refused),
      listLater: vi.fn(async () => ({ items: [saved], next: null, counts: { inProgress: 1, archived: 0, completed: 0 } })),
      setLaterStatus: vi.fn(), removeLaterItem: vi.fn(async () => ({ removed: false })),
    };
    const read = vi.fn();
    try {
      render(<MessagesView alt={alt} desktop data={data} messagingApi={messagingApi} onReadConversation={read} />);
      click(/^Later/);
      await screen.findAllByRole("button", { name: /Saved older steward line/ });
      fireEvent.click(document.querySelector(".inbox-later__open"));
      await act(async () => {});
      expect(messagingApi.loadSourceLanding).toHaveBeenCalledWith({ conversationId: "conv-1", messageId: "post-9" });
      await act(async () => { for (const callback of held.splice(0)) callback(0); await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(read).not.toHaveBeenCalled();
    } finally {
      frame.mockRestore();
    }
  });

  it("keeps an earlier Return's read receipt when a later link to another message in that conversation is refused (#15240)", async () => {
    const held = [];
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { held.push(callback); return held.length; });
    window.history.replaceState({}, "", "/m/messages?conversation=older&message=post-9");
    const refused = Object.assign(new Error("denied"), { status: 403 });
    const message9 = { id: "post-9", sender_kind: "steward", sender_name: "Older steward", body: "The Return's own message", created_at: "2026-11-01T10:00:00.000Z" };
    const loadSourceLanding = vi.fn().mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce({ message: message9 }).mockRejectedValueOnce(refused);
    const read = vi.fn();
    const older = { id: "older", sender: "Older steward", preview: "Earlier", messages: [] };
    const page = (conversations, intent = null) => <MessagesView alt={alt} desktop data={{ ...data, conversations }} messagingApi={{ loadSourceLanding }}
      onReadConversation={read} notificationOpenIntent={intent} />;
    try {
      const view = render(page(data.conversations));
      await act(async () => {});
      search("Alex");
      view.rerender(page([...data.conversations, older]));
      click(/^Return to/);
      await act(async () => {});
      expect(loadSourceLanding).toHaveBeenCalledTimes(2);
      // Before the Return's receipt goes, a link to another message there is refused.
      window.history.replaceState({}, "", "/m/messages?conversation=older&message=post-2");
      view.rerender(page([...data.conversations, older], { path: "/m/messages?conversation=older&message=post-2", id: 2 }));
      await act(async () => {});
      expect(loadSourceLanding).toHaveBeenLastCalledWith({ conversationId: "older", messageId: "post-2" });
      const before = read.mock.calls.length;
      await act(async () => { for (const callback of held.splice(0)) callback(0); await new Promise((resolve) => setTimeout(resolve, 0)); });
      // The Return's receipt still goes.
      expect(read.mock.calls.length).toBe(before + 1);
      expect(read).toHaveBeenLastCalledWith("older");
    } finally {
      frame.mockRestore();
    }
  });

  it("keeps Resume for a reply that holds only a task or form card after another result opens (#15180)", async () => {
    endMessageDraftSession();
    const card = { kind: "form", id: "form-a", title: "Fictional grievance form", status: "open" };
    const itemsApi = { scopeKey: "scope-a", items: vi.fn(async () => ({ items: [card], nextCursor: null })), cards: vi.fn(async () => ({ cards: [] })), send: vi.fn() };
    render(<MessagesView alt={alt} desktop data={data} conversationItemsApi={itemsApi} staffAccess onReadConversation={vi.fn()} />);
    click(/Alex Rivera/);
    fireEvent.click(await screen.findByRole("button", { name: "Attach a task or form" }));
    fireEvent.click(await screen.findByRole("button", { name: /Fictional grievance form/ }));
    expect(screen.getByRole("button", { name: "Remove attached item" })).toBeInTheDocument();
    search("committee");
    click(/Campaign committee member/);
    click("Resume draft for Alex Rivera");
    expect(field(1)).toHaveValue("");
    expect(screen.getByRole("button", { name: "Remove attached item" })).toBeInTheDocument();
    endMessageDraftSession();
  });

  it("does not call a pending or delivered message a saved draft", async () => {
    const delivery = Promise.withResolvers();
    render(<Workspace alt={alt} peerContactApi={{ send: () => delivery.promise }} />);
    click(/Alex Rivera/);
    fireEvent.change(field(1), { target: { value: "Sent once" } });
    fireEvent.submit(field(1).closest("form"));
    search("committee");
    expect(screen.getByRole("button", { name: "Return to Alex Rivera" })).toBeVisible();
    await act(async () => delivery.resolve({ message: { id: "delivered", body: "Sent once", sentByMe: true, createdAt: "2026-12-01T05:00:00Z" } }));
    click("Return to Alex Rivera");
    expect(field(1)).toHaveValue("");
  });

  it("keeps the reader after a read receipt but removes the shortcut when access changes", () => {
    const page = (unread, member = data.member) => <MessagesView alt={alt} desktop onReadConversation={vi.fn()}
      data={{ ...data, member, conversations: [{ ...data.conversations[0], unread }] }} />;
    const view = render(page(1));
    click(/^Unread/);
    click(/Campaign committee member/);
    fireEvent.change(field(0), { target: { value: "Private reply" } });
    view.rerender(page(0));
    expect(field(0)).toHaveValue("Private reply");
    search("no matching person");
    expect(field(0)).toBeNull();
    expect(screen.getByRole("button", { name: /^Resume draft/ })).toBeVisible();
    view.rerender(page(0, { id: "another-reader" }));
    expect(screen.queryByRole("button", { name: /Resume draft|Return to/i })).toBeNull();
  });
});

describe.each([false, true])("a notice that lands on a Messages filter (alt=%s)", (alt) => {
  it("selects Tasks from a task discussion notice", () => {
    window.history.replaceState({}, "", "/m/messages");
    const notice = { ...reminderNotice, kind: "tasks", copy_key: "task.message", title: "Ari wrote about a task you are on",
      body: "Open Tasks to read the private conversation." };
    render(<Workspace alt={alt} notice={notice} />);
    fireEvent.click(screen.getByRole("button", { name: "Show notices" }));
    fireEvent.click(screen.getByRole("button", { name: /Ari wrote about a task/ }));
    expect(window.location.search).toBe("?filter=task");
    expect(screen.getByRole("button", { name: /^Tasks/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("closes the open conversation and clears the search", () => {
    window.history.replaceState({}, "", "/m/messages");
    render(<Workspace alt={alt} />);
    fireEvent.click(screen.getByRole("button", { name: /Campaign committee member/ }));
    expect(screen.getByText("Text belonging to the prior private thread")).toBeVisible();
    fireEvent.change(screen.getAllByPlaceholderText("Search people & threads…")[0], { target: { value: "steward" } });
    openNotice();
    expect(screen.queryByText("Text belonging to the prior private thread")).not.toBeInTheDocument();
    for (const field of screen.getAllByPlaceholderText("Search people & threads…")) expect(field).toHaveValue("");
  });

  it.each(readers)("keeps a %s reply through any number of landings", (_kind, { name, placeholder }) => {
    window.history.replaceState({}, "", "/m/messages");
    render(<Workspace alt={alt} />);
    fireEvent.click(screen.getByRole("button", { name }));
    fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: "My unsent reply" } });
    for (let round = 0; round < 3; round += 1) {
      openNotice();
      expect(screen.queryByPlaceholderText(placeholder)).not.toBeInTheDocument();
      reopen(name);
      expect(screen.getByPlaceholderText(placeholder)).toHaveValue("My unsent reply");
    }
  });

  it("shows a two-person send from before the landing as pending, then clears it once delivered", async () => {
    window.history.replaceState({}, "", "/m/messages");
    let finish;
    const send = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    render(<Workspace alt={alt} peerContactApi={{ send }} />);
    const [, { name, placeholder }] = readers[1];
    fireEvent.click(screen.getByRole("button", { name }));
    fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: "First reply" } });
    fireEvent.submit(screen.getByPlaceholderText(placeholder).closest("form"));
    openNotice();
    reopen(name);
    expect(screen.getByPlaceholderText(placeholder)).toHaveAttribute("readonly");
    await act(async () => finish({ message: { id: "delivered", body: "First reply", sentByMe: true, createdAt: "2026-12-01T05:00:00Z" } }));
    expect(screen.getByPlaceholderText(placeholder)).toHaveValue("");
  });
});

it("closes the alternate shell's Details along with the conversation", () => {
  window.history.replaceState({}, "", "/m/messages");
  const { container } = render(<Workspace alt />);
  fireEvent.click(screen.getByRole("button", { name: /Campaign committee member/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Details$/i }));
  expect(container.querySelector(".ug-msg-app")).toHaveClass("ug-info-open");
  openNotice();
  const inbox = container.querySelector(".ug-msg-app");
  expect(inbox).toHaveAttribute("data-view", "list");
  expect(inbox).not.toHaveClass("ug-info-open");
});

// #11156: a send that settles after its reader closed never
// writes through that reader, and a steward reader belongs to one member.
describe.each([false, true])("sends that settle after the reader closed (alt=%s)", (alt) => {
  const [stewardReader, peerReader] = readers.map(([, reader]) => reader);
  const field = (reader) => screen.getByPlaceholderText(reader.placeholder);
  const change = (reader, value) => fireEvent.change(field(reader), { target: { value } });
  const submit = (reader) => fireEvent.submit(field(reader).closest("form"));

  it("does not overwrite a newer steward reply when a send from before the landing fails", async () => {
    let fail;
    const onSendMessage = vi.fn(() => new Promise((_resolve, reject) => { fail = reject; }));
    function StewardPage() {
      const [intent, setIntent] = useState(null);
      return <LanguageProvider lang="en">
        <button type="button" onClick={() => {
          window.history.pushState({}, "", "/m/messages?filter=reminder");
          setIntent({ path: "/m/messages?filter=reminder", id: 1 });
        }}>Open reminders</button>
        <MessagesView alt={alt} desktop data={data} notificationOpenIntent={intent} onSendMessage={onSendMessage} onReadConversation={vi.fn()} />
      </LanguageProvider>;
    }
    window.history.replaceState({}, "", "/m/messages");
    render(<StewardPage />);
    fireEvent.click(screen.getByRole("button", { name: stewardReader.name }));
    change(stewardReader, "First reply");
    submit(stewardReader);
    fireEvent.click(screen.getByRole("button", { name: "Open reminders" }));
    reopen(stewardReader.name);
    change(stewardReader, "Newer private reply");
    await act(async () => fail(new Error("Send failed")));
    expect(field(stewardReader)).toHaveValue("Newer private reply");
  });

  it("does not offer a second send of the same two-person reply in flight", () => {
    const send = vi.fn(() => new Promise(() => {}));
    window.history.replaceState({}, "", "/m/messages");
    render(<Workspace alt={alt} peerContactApi={{ send }} />);
    fireEvent.click(screen.getByRole("button", { name: peerReader.name }));
    change(peerReader, "One intended delivery");
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));
    openNotice();
    reopen(peerReader.name);
    fireEvent.click(screen.getByRole("button", { name: /^(Send|Sending)/i }));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("leaves no device-parity key behind when a two-person send settles with no reader mounted", async () => {
    let finish;
    const send = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    window.history.replaceState({}, "", "/m/messages");
    render(<Workspace alt={alt} peerContactApi={{ send }} />);
    fireEvent.click(screen.getByRole("button", { name: peerReader.name }));
    change(peerReader, "A delivered draft");
    submit(peerReader);
    openNotice();
    const key = "messages.peer.member-1.peer-1.draft";
    expect(deviceParitySnapshot().find((row) => row.key === key)).toBeUndefined();
    await act(async () => finish({ message: { id: "delivered", body: "A delivered draft", sentByMe: true, createdAt: "2026-12-01T05:00:00Z" } }));
    expect(readMessageDraft(messageDraftKey("member-1", "peer", "peer-1"))).toBe("");
    expect(deviceParitySnapshot().find((row) => row.key === key)).toBeUndefined();
  });

  it("does not bring a steward draft back after a member switch", () => {
    window.history.replaceState({}, "", "/m/messages");
    const page = (memberId) => <LanguageProvider lang="en">
      <MessagesView alt={alt} desktop data={{ ...data, member: { id: memberId } }} onReadConversation={vi.fn()} />
    </LanguageProvider>;
    const mounted = render(page("member-1"));
    fireEvent.click(screen.getByRole("button", { name: stewardReader.name }));
    change(stewardReader, "Previous member's private draft");
    fireEvent.click(screen.getByRole("button", { name: peerReader.name }));
    fireEvent.click(screen.getByRole("button", { name: stewardReader.name }));
    expect(field(stewardReader)).toHaveValue("Previous member's private draft");
    mounted.rerender(page("member-2"));
    expect(field(stewardReader)).toHaveValue("");
    expect(readMessageDraft(messageDraftKey("member-1", "steward", "conv-1"))).toBe("");
    mounted.rerender(page("member-1"));
    expect(field(stewardReader)).toHaveValue("");
  });
});

// #11156: a retry after a lost response, from a reopened
// reader, reuses the original operation ID, so the reply is delivered once.
it.each([false, true])("retries an unconfirmed two-person reply with the original operation ID (alt=%s)", async (alt) => {
  let loseResponse;
  const received = new Map();
  const send = vi.fn((_thread, body, operationId) => {
    if (!received.has(operationId)) {
      received.set(operationId, { id: `message-${received.size + 1}`, body, sentByMe: true, createdAt: "2026-12-01T05:00:00Z" });
    }
    if (received.size === 1 && send.mock.calls.length === 1) {
      return new Promise((_resolve, reject) => { loseResponse = reject; });
    }
    return Promise.resolve({ message: received.get(operationId) });
  });
  window.history.replaceState({}, "", "/m/messages");
  render(<Workspace alt={alt} peerContactApi={{ send }} />);
  const [, { name, placeholder }] = readers[1];
  fireEvent.click(screen.getByRole("button", { name }));
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: "Deliver this once" } });
  fireEvent.click(screen.getByRole("button", { name: /^Send$/ }));
  openNotice();
  reopen(name);
  expect(screen.getByPlaceholderText(placeholder)).toHaveAttribute("readonly");
  await act(async () => loseResponse(Object.assign(new Error("The server's reply was lost"), { status: 0 })));
  expect(screen.getByPlaceholderText(placeholder)).toHaveValue("Deliver this once");
  expect(screen.getByPlaceholderText(placeholder)).not.toHaveAttribute("readonly");
  expect(screen.getByRole("alert")).toBeInTheDocument();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: /^Send$/ })));
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][2]).toBe(send.mock.calls[0][2]);
  expect(received.size).toBe(1);
});

// #11150 acceptance: a chapter-channel notice opens Messages on its chapter
// channels for the selected chapter, and the open reader's reply survives.
it.each([false, true])("opens the chapter channels from a channel notice and keeps the reply (alt=%s)", (alt) => {
  function ChannelPage() {
    const [open, setOpen] = useState(false);
    const [intent, setIntent] = useState(null);
    return <LanguageProvider lang="en">
      <button type="button" onClick={() => setOpen(true)}>Show notices</button>
      <MessagesView alt={alt} desktop data={data} onReadConversation={vi.fn()} notificationOpenIntent={intent} />
      {open && <NotificationsDialog
        notifications={[{ id: "n-2", kind: "messages", copy_key: "channel.mention", source_chapter_id: "ch1",
          title: "Pat mentioned you in a campaign channel", body: "Open Messages to read it.", created_at: "2026-11-29T11:00:00.000Z" }]}
        chapterId="ch1"
        onClose={() => setOpen(false)}
        onReadAll={vi.fn()}
        onOpenDestination={({ path }) => {
          window.history.pushState({}, "", path);
          setOpen(false);
          setIntent((previous) => ({ path, id: (previous?.id ?? 0) + 1 }));
        }}
      />}
    </LanguageProvider>;
  }
  window.history.replaceState({}, "", "/m/messages");
  render(<ChannelPage />);
  const [, { name, placeholder }] = readers[0];
  fireEvent.click(screen.getByRole("button", { name }));
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: "Reply before the mention" } });
  fireEvent.click(screen.getByRole("button", { name: "Show notices" }));
  fireEvent.click(screen.getByRole("button", { name: /Pat mentioned you/ }));
  expect(window.location.search).toBe("?filter=channel");
  expect(screen.getByRole("button", { name: /^Channels/i, pressed: true })).toBeInTheDocument();
  expect(screen.queryByPlaceholderText(placeholder)).not.toBeInTheDocument();
  reopen(name);
  expect(screen.getByPlaceholderText(placeholder)).toHaveValue("Reply before the mention");
});

// #15218 (class: a pending two-person link judged by the wrong list state;
// #15220 is its second line). A Host plays the app: it re-validates the list
// the view publishes (onPeerContactChange) and passes it back as data, and a
// loader refresh replaces it.
describe.each([false, true])("pending two-person links and the lists that arrive (alt=%s)", (alt) => {
  const search = (value) => fireEvent.change(screen.getByPlaceholderText("Search people & threads…"), { target: { value } });
  const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
  const composer = () => screen.queryByPlaceholderText("Private message…");
  const alex = { id: "peer-1", peerName: "Alex Rivera", peerInitials: "AR", unreadCount: 0, updatedAt: "2026-11-29T10:00:00.000Z", messages: [] };
  const sam = { id: "peer-x", peerName: "Sam Ortiz", peerInitials: "SO", unreadCount: 1, updatedAt: "2026-11-29T11:00:00.000Z",
    messages: [{ id: "sam-1", body: "Private note from Sam", sentByMe: false, createdAt: "2026-11-29T11:00:00.000Z" }] };
  const list = (...conversations) => ({ available: true, canRequest: false, code: "", incoming: [], outgoing: [], conversations });
  const published = [];
  function Host({ api, intent = null, refresh = null, focus = null, messagingApi = undefined, broadcasts = [], ...extra }) {
    const [peerContact, setPeerContact] = useState(list(alex));
    useEffect(() => { if (refresh) setPeerContact(refresh); }, [refresh]);
    return <MessagesView alt={alt} desktop data={{ ...data, broadcasts, peerContact }} peerContactApi={api} onReadConversation={vi.fn()} notificationOpenIntent={intent} focus={focus} messagingApi={messagingApi} {...extra}
      onPeerContactChange={(value) => { const next = sanitizePeerContactProjection(value); published.push(next); if (next) setPeerContact(next); return next; }} />;
  }
  const linkTo = (id) => { window.history.pushState({}, "", `/m/messages?peerConversation=${id}`); return { path: `/m/messages?peerConversation=${id}`, id: Math.random() }; };

  it("does not call a pending link gone when the view's own send comes back as a new list (#15218)", async () => {
    const delivery = Promise.withResolvers();
    const api = { list: vi.fn(async () => list(alex, sam)), send: vi.fn(() => delivery.promise), markRead: vi.fn(async () => ({ unreadCount: 0 })) };
    const view = render(<Host api={api} />);
    click(/Alex Rivera/);
    fireEvent.change(composer(), { target: { value: "Sent while Sam waits" } });
    fireEvent.submit(composer().closest("form"));
    const intent = linkTo("peer-x");
    view.rerender(<Host api={api} intent={intent} />);
    await act(async () => delivery.resolve({ message: { id: "alex-2", body: "Sent while Sam waits", sentByMe: true, createdAt: "2026-11-29T12:00:00.000Z" } }));
    expect(screen.queryByText("That message is no longer available, or you no longer have access to it.")).toBeNull();
    // The loader's own refresh carries Sam, and the link still opens it.
    view.rerender(<Host api={api} intent={intent} refresh={list({ ...alex, updatedAt: "2026-11-29T12:00:00.000Z" }, sam)} />);
    await waitFor(() => expect(api.markRead).toHaveBeenCalledWith("peer-x"));
    expect(composer()).toBeVisible();
  });

  it("still judges an unchanged loader refresh after a read-state echo, so a gone link says so (#15218 review P1)", async () => {
    const api = { list: vi.fn(), send: vi.fn(), markRead: vi.fn(async () => ({ unreadCount: 0 })) };
    const unreadAlex = { ...alex, unreadCount: 1, messages: [{ id: "alex-1", body: "Hello from Alex", sentByMe: false, createdAt: "2026-11-29T10:00:00.000Z" }] };
    const view = render(<Host api={api} refresh={list(unreadAlex)} />);
    await act(async () => {});
    click(/Alex Rivera/);
    // Opening Alex sends its read receipt; the view's own update echoes back.
    await waitFor(() => expect(api.markRead).toHaveBeenCalledWith("peer-1"));
    await act(async () => {});
    const intent = linkTo("peer-x");
    view.rerender(<Host api={api} intent={intent} refresh={list(unreadAlex)} />);
    await act(async () => {});
    // The loader reads the same list again (a new object, unchanged content).
    view.rerender(<Host api={api} intent={intent} refresh={list({ ...unreadAlex, unreadCount: 0 })} />);
    await act(async () => {});
    expect(screen.getByText("That message is no longer available, or you no longer have access to it.")).toBeVisible();
  });

  it("keeps a Try again read alive through the view's own echo and opens the link it finds (#15218 review P1)", async () => {
    const window50 = Array.from({ length: 50 }, (_, index) => index === 0 ? alex
      : { id: `peer-f${index}`, peerName: `Filler ${index}`, peerInitials: "FI", unreadCount: 0, updatedAt: "2026-11-28T10:00:00.000Z", messages: [] });
    const delivery = Promise.withResolvers();
    const read = Promise.withResolvers();
    const sentAlex = { ...alex, updatedAt: "2026-11-29T12:00:00.000Z",
      messages: [{ id: "alex-2", body: "Sent during Try again", sentByMe: true, createdAt: "2026-11-29T12:00:00.000Z" }] };
    const api = { list: vi.fn().mockReturnValueOnce(read.promise).mockResolvedValue(list(...window50.slice(2), sentAlex, sam)),
      send: vi.fn(() => delivery.promise), markRead: vi.fn(async () => ({ unreadCount: 0 })) };
    published.length = 0;
    const view = render(<Host api={api} refresh={list(...window50)} />);
    await act(async () => {});
    click(/Alex Rivera/);
    fireEvent.change(composer(), { target: { value: "Sent during Try again" } });
    fireEvent.submit(composer().closest("form"));
    const intent = linkTo("peer-x");
    view.rerender(<Host api={api} intent={intent} refresh={list(...window50)} />);
    await act(async () => {});
    expect(screen.getByText("This conversation is not in your recent messages. It may be older.")).toBeVisible();
    click("Try again");
    await act(async () => delivery.resolve({ message: { id: "alex-2", body: "Sent during Try again", sentByMe: true, createdAt: "2026-11-29T12:00:00.000Z" } }));
    await act(async () => read.resolve(list(...window50.slice(2), alex, sam)));
    await waitFor(() => expect(api.markRead).toHaveBeenCalledWith("peer-x"));
    // The answer read before the send was read again, not applied over it.
    expect(api.list).toHaveBeenCalledTimes(2);
    // The app accepted every list the view published, and the last carries Sam.
    expect(published.every(Boolean)).toBe(true);
    expect(published.at(-1).conversations.map((item) => item.id)).toContain("peer-x");
    // The send confirmed during the read is still in Alex's conversation.
    click(/Alex Rivera/);
    expect(composer()).toBeVisible();
    expect(screen.getAllByText("Sent during Try again").length).toBeGreaterThan(0);
  });

  it("ends a Try again across a failed refresh and a late send on the fresh list, with Alex kept (#15218 review P1)", async () => {
    const delivery = Promise.withResolvers();
    const read = Promise.withResolvers();
    const sentAlex = { ...alex, updatedAt: "2026-11-29T12:00:00.000Z",
      messages: [{ id: "alex-2", body: "Sent before the refresh failed", sentByMe: true, createdAt: "2026-11-29T12:00:00.000Z" }] };
    const api = { list: vi.fn().mockReturnValueOnce(read.promise).mockResolvedValue(list(sentAlex, sam)),
      send: vi.fn(() => delivery.promise), markRead: vi.fn(async () => ({ unreadCount: 0 })) };
    published.length = 0;
    const view = render(<Host api={api} />);
    click(/Alex Rivera/);
    fireEvent.change(composer(), { target: { value: "Sent before the refresh failed" } });
    fireEvent.submit(composer().closest("form"));
    const intent = linkTo("peer-x");
    view.rerender(<Host api={api} intent={intent} refresh={{ available: false }} />);
    await act(async () => {});
    click("Try again");
    await act(async () => delivery.resolve({ message: { id: "alex-2", body: "Sent before the refresh failed", sentByMe: true, createdAt: "2026-11-29T12:00:00.000Z" } }));
    await act(async () => read.resolve(list(alex, sam)));
    await waitFor(() => expect(api.markRead).toHaveBeenCalledWith("peer-x"));
    const last = published.filter(Boolean).at(-1);
    expect(last.available).toBe(true);
    expect(last.conversations.map((item) => item.id).sort()).toEqual(["peer-1", "peer-x"]);
    click(/Alex Rivera/);
    expect(screen.getAllByText("Sent before the refresh failed").length).toBeGreaterThan(0);
  });

  it("does not reopen or mark read a conversation left selected after Dismiss when a later list restores it (#15220)", async () => {
    const api = { list: vi.fn(async () => ({ available: false })), send: vi.fn(), markRead: vi.fn(async () => ({ unreadCount: 0 })) };
    const view = render(<Host api={api} />);
    click(/Alex Rivera/);
    expect(composer()).toBeVisible();
    // A refresh fails, so Alex's row leaves the list while Alex stays selected;
    // a notice for Alex then waits, and the next refresh fails too.
    view.rerender(<Host api={api} refresh={{ available: false }} />);
    await act(async () => {});
    const intent = linkTo("peer-1");
    view.rerender(<Host api={api} intent={intent} refresh={{ available: false }} />);
    await act(async () => {});
    view.rerender(<Host api={api} intent={intent} refresh={{ available: false, retry: 1 }} />);
    await act(async () => {});
    expect(screen.getByText("The linked message could not be loaded.")).toBeVisible();
    click("Dismiss");
    // A later list restores Alex with something unread.
    view.rerender(<Host api={api} intent={intent} refresh={list({ ...alex, unreadCount: 1, updatedAt: "2026-11-29T12:30:00.000Z",
      messages: [{ id: "alex-9", body: "New from Alex", sentByMe: false, createdAt: "2026-11-29T12:30:00.000Z" }] })} />);
    await act(async () => {});
    expect(composer()).toBeNull();
    expect(api.markRead).not.toHaveBeenCalledWith("peer-1");
  });

  // #15227: a search or card result that opens another conversation while a
  // Try again read (or its re-read) is running ends the linked-message notice.
  it.each([false, true])("ends the notice when another conversation opens during a Try again read (re-read=%s) (#15227)", async (reread) => {
    const delivery = Promise.withResolvers();
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    const api = { list: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise),
      send: vi.fn(() => delivery.promise), markRead: vi.fn(async () => ({ unreadCount: 0 })) };
    const view = render(<Host api={api} />);
    if (reread) {
      click(/Alex Rivera/);
      fireEvent.change(composer(), { target: { value: "Sent during Try again" } });
      fireEvent.submit(composer().closest("form"));
    }
    const intent = linkTo("peer-x");
    view.rerender(<Host api={api} intent={intent} refresh={{ available: false }} />);
    await act(async () => {});
    click("Try again");
    if (reread) {
      // A send confirmed during the read sends its answer to be read again.
      await act(async () => delivery.resolve({ message: { id: "alex-2", body: "Sent during Try again", sentByMe: true, createdAt: "2026-11-29T12:00:00.000Z" } }));
      await act(async () => first.resolve(list(alex, sam)));
      expect(api.list).toHaveBeenCalledTimes(2);
    }
    expect(screen.getByText("Opening the linked message…")).toBeVisible();
    view.rerender(<Host api={api} intent={intent} refresh={{ available: false }} focus={{ conversationId: "conv-1" }} />);
    await act(async () => {});
    expect(screen.queryByText("Opening the linked message…")).toBeNull();
    expect(screen.getAllByText("Text belonging to the prior private thread").length).toBeGreaterThan(0);
    // The late answer neither reopens the link nor marks it read.
    await act(async () => (reread ? second : first).resolve(list(alex, sam)));
    expect(screen.queryByText("Opening the linked message…")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.markRead).not.toHaveBeenCalledWith("peer-x");
    expect(screen.getAllByText("Text belonging to the prior private thread").length).toBeGreaterThan(0);
  });

  it("keeps an exact read in flight when a result names the same message, and shows the message (#15227 review P1)", async () => {
    const read = Promise.withResolvers();
    const loadSourceLanding = vi.fn(() => read.promise);
    const api = { list: vi.fn(), send: vi.fn(), markRead: vi.fn(async () => ({ unreadCount: 0 })) };
    window.history.pushState({}, "", "/m/messages?conversation=conv-1&message=old-1");
    const intent = { path: "/m/messages?conversation=conv-1&message=old-1", id: Math.random() };
    const view = render(<Host api={api} messagingApi={{ loadSourceLanding }} intent={intent} />);
    await act(async () => {});
    expect(loadSourceLanding).toHaveBeenCalledTimes(1);
    view.rerender(<Host api={api} messagingApi={{ loadSourceLanding }} intent={intent} focus={{ conversationId: "conv-1", messageId: "old-1" }} />);
    await act(async () => {});
    await act(async () => read.resolve({ message: { id: "old-1", sender_kind: "steward", sender_name: "Chapter steward", body: "The older linked message", created_at: "2026-11-01T10:00:00.000Z" } }));
    expect(screen.getAllByText("The older linked message").length).toBeGreaterThan(0);
    expect(screen.queryByText("Opening the linked message…")).toBeNull();
  });

  // #15231 (class: a selection taken outside the openers skips their
  // supersede step; #15229 is its second line).
  it("opens an announcement from a result over a direct conversation still loading its linked message, and only then marks it read (#15231)", async () => {
    const read = Promise.withResolvers();
    const loadSourceLanding = vi.fn(() => read.promise);
    const onReadBroadcast = vi.fn(async () => {});
    const broadcasts = [{ id: "b-1", title: "July chapter meeting", sender: "Local 12", body: "Thursday 6pm at the hall.", unread: true, publishedAt: "2026-07-10T18:00:00.000Z" }];
    const api = { list: vi.fn(), send: vi.fn(), markRead: vi.fn(async () => ({ unreadCount: 0 })) };
    window.history.pushState({}, "", "/m/messages?conversation=conv-1&message=old-1");
    const intent = { path: "/m/messages?conversation=conv-1&message=old-1", id: Math.random() };
    const view = render(<Host api={api} messagingApi={{ loadSourceLanding }} intent={intent} broadcasts={broadcasts} onReadBroadcast={onReadBroadcast} />);
    await act(async () => {});
    expect(screen.getByText("Opening the linked message…")).toBeVisible();
    expect(screen.getAllByText("Text belonging to the prior private thread").length).toBeGreaterThan(0);
    view.rerender(<Host api={api} messagingApi={{ loadSourceLanding }} intent={intent} broadcasts={broadcasts} onReadBroadcast={onReadBroadcast} focus={{ broadcastId: "b-1" }} />);
    await act(async () => {});
    expect(onReadBroadcast).toHaveBeenCalledWith("b-1");
    expect(screen.getAllByText("Thursday 6pm at the hall.").length).toBeGreaterThan(0);
    expect(screen.queryByText("Text belonging to the prior private thread")).toBeNull();
    expect(screen.queryByText("Opening the linked message…")).toBeNull();
    // The late answer for the conversation it replaced changes nothing.
    await act(async () => read.resolve({ message: { id: "old-1", sender_kind: "steward", sender_name: "Chapter steward", body: "The older linked message", created_at: "2026-11-01T10:00:00.000Z" } }));
    expect(screen.getAllByText("Thursday 6pm at the hall.").length).toBeGreaterThan(0);
    expect(screen.queryByText("The older linked message")).toBeNull();
  });

  it("ends the two-person link notice when a first steward message's new thread opens during Try again (#15229)", async () => {
    const start = Promise.withResolvers();
    const retry = Promise.withResolvers();
    const onStartStewardConversation = vi.fn(() => start.promise);
    const api = { list: vi.fn(() => retry.promise), send: vi.fn(), markRead: vi.fn(async () => ({ unreadCount: 0 })) };
    const focus = { view: "messages", startStewardUserId: "steward-a", stewardName: "Steward A" };
    const view = render(<Host api={api} focus={focus} onStartStewardConversation={onStartStewardConversation} />);
    const section = screen.getByRole("heading", { name: "Start a conversation with Steward A" }).closest("section");
    fireEvent.change(section.querySelector("textarea"), { target: { value: "First note to Steward A" } });
    fireEvent.click(within(section).getByRole("button", { name: "Start conversation" }));
    expect(onStartStewardConversation).toHaveBeenCalled();
    const intent = linkTo("peer-x");
    view.rerender(<Host api={api} focus={focus} onStartStewardConversation={onStartStewardConversation} intent={intent} refresh={{ available: false }} />);
    await act(async () => {});
    click("Try again");
    expect(screen.getByText("Opening the linked message…")).toBeVisible();
    // The start settles first and its new thread opens.
    await act(async () => start.resolve({ conversationId: "conv-1" }));
    expect(screen.getAllByText("Text belonging to the prior private thread").length).toBeGreaterThan(0);
    expect(screen.queryByText("Opening the linked message…")).toBeNull();
    // The retry's late answer neither reopens the link nor marks it read.
    await act(async () => retry.resolve(list(alex, sam)));
    expect(screen.queryByText("Opening the linked message…")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.markRead).not.toHaveBeenCalledWith("peer-x");
    expect(screen.getAllByText("Text belonging to the prior private thread").length).toBeGreaterThan(0);
  });
});

// #15231 class review: an open task is never closed by these paths. A first
// message that settles later leaves it, its draft and its send alone, and an
// announcement from a result is acknowledged only once the task has closed.
describe.each([false, true])("an open task stays in front of a late start or an announcement result (alt=%s)", (alt) => {
  afterEach(() => endMessageDraftSession());
  const taskData = { ...data, tasks: [{ id: "task-1", title: "Translate notice", status: "in_progress", assigneeId: "member-1", createdBy: "other" }], taskMessages: [],
    broadcasts: [{ id: "ann", sender: "Officer", title: "Bulletin", body: "Announcement body", unread: true, publishedAt: "2026-11-29T11:00:00Z" }] };
  const dialog = () => screen.queryByRole("dialog", { name: "Translate notice" });
  const openTask = (view, page) => { window.history.replaceState({}, "", "/m/messages?taskThread=task-1"); view.rerender(page(null)); };

  it("keeps the task and its draft when a first steward message settles after it opened (#15229 review P1)", async () => {
    const first = Promise.withResolvers();
    const start = vi.fn(() => first.promise);
    const page = (focus) => <MessagesView desktop alt={alt} data={taskData} focus={focus} onStartStewardConversation={start} onReadConversation={vi.fn()} onSendTaskMessage={vi.fn()} />;
    const view = render(page({ startStewardUserId: "new", stewardName: "New committee member" }));
    const input = screen.getByPlaceholderText("What would you like help with?");
    fireEvent.change(input, { target: { value: "Hello" } });
    fireEvent.submit(input.closest("form"));
    expect(start).toHaveBeenCalled();
    openTask(view, page);
    fireEvent.change(dialog().querySelector("textarea"), { target: { value: "My task message" } });
    await act(async () => first.resolve({ conversationId: "conv-1" }));
    expect(dialog()).not.toBeNull();
    expect(dialog().querySelector("textarea")).toHaveValue("My task message");
  });

  it("acknowledges an announcement from a result only after the task in front closes (#15231 review P1)", async () => {
    const read = vi.fn();
    const page = (focus) => <MessagesView desktop alt={alt} data={taskData} focus={focus} onReadBroadcast={read} onReadConversation={vi.fn()} onSendTaskMessage={vi.fn()} />;
    const view = render(page(null));
    openTask(view, page);
    expect(dialog()).toBeVisible();
    window.history.replaceState({}, "", "/m/messages");
    view.rerender(page({ broadcastId: "ann" }));
    await act(async () => {});
    expect(dialog()).toBeVisible();
    expect(read).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith("ann"));
    expect(screen.getAllByText("Announcement body").length).toBeGreaterThan(0);
  });

  it("acknowledges the announcement once the task in front leaves with a refresh, and never for another reader (#15231 delta review P2)", async () => {
    const read = vi.fn();
    const page = (focus, shown = taskData) => <MessagesView desktop alt={alt} data={shown} focus={focus} onReadBroadcast={read} onReadConversation={vi.fn()} onSendTaskMessage={vi.fn()} />;
    const view = render(page(null));
    openTask(view, page);
    window.history.replaceState({}, "", "/m/messages");
    const focus = { broadcastId: "ann" };
    view.rerender(page(focus));
    await act(async () => {});
    expect(read).not.toHaveBeenCalled();
    // A refresh without the task: the announcement is what is on screen now.
    view.rerender(page(focus, { ...taskData, tasks: [] }));
    await waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith("ann"));
    // Deferred again under a task, then the reader changes as the task leaves.
    read.mockClear();
    openTask(view, (f) => page(f ?? focus));
    expect(dialog()).toBeVisible();
    const again = { broadcastId: "ann", nonce: 2 };
    view.rerender(page(again));
    await act(async () => {});
    view.rerender(page(again, { ...taskData, member: { id: "member-2" }, tasks: [] }));
    await act(async () => {});
    expect(read).not.toHaveBeenCalled();
  });

  // #15248 (class, with #15236 and #15238): announcement navigation and its
  // read receipts mark read only what the reader sees, once.
  it("marks read only the announcement when a result names a conversation too (#15248)", async () => {
    const read = vi.fn();
    const readConversation = vi.fn();
    render(<MessagesView desktop alt={alt} data={taskData} focus={{ conversationId: "conv-1", broadcastId: "ann" }} onReadBroadcast={read}
      onReadConversation={readConversation} onSendTaskMessage={vi.fn()} />);
    await act(async () => {});
    expect(read).toHaveBeenCalledExactlyOnceWith("ann");
    expect(readConversation).not.toHaveBeenCalled();
    expect(screen.getAllByText("Announcement body").length).toBeGreaterThan(0);
    expect(screen.queryByText("Text belonging to the prior private thread")).toBeNull();
  });

  it("acknowledges a deferred announcement once it is back on screen after a refresh dropped it (#15248)", async () => {
    const read = vi.fn();
    const page = (focus, shown = taskData) => <MessagesView desktop alt={alt} data={shown} focus={focus} onReadBroadcast={read} onReadConversation={vi.fn()} onSendTaskMessage={vi.fn()} />;
    const view = render(page(null));
    openTask(view, page);
    window.history.replaceState({}, "", "/m/messages");
    const focus = { broadcastId: "ann" };
    view.rerender(page(focus));
    await act(async () => {});
    expect(read).not.toHaveBeenCalled();
    // A refresh drops the announcement and closes the task; nothing is acknowledged unseen.
    view.rerender(page(focus, { ...taskData, broadcasts: [], tasks: [] }));
    await act(async () => {});
    expect(read).not.toHaveBeenCalled();
    // It comes back: now it is on screen, and it is acknowledged once.
    view.rerender(page(focus, { ...taskData, tasks: [] }));
    await waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith("ann"));
    expect(screen.getAllByText("Announcement body").length).toBeGreaterThan(0);
  });

  it("sends one read receipt when a deferred announcement is then opened by its link (#15238)", async () => {
    const read = vi.fn();
    const page = (focus, intent = null) => <MessagesView desktop alt={alt} data={taskData} focus={focus} onReadBroadcast={read} onReadConversation={vi.fn()}
      onSendTaskMessage={vi.fn()} notificationOpenIntent={intent} />;
    const view = render(page(null));
    openTask(view, page);
    window.history.replaceState({}, "", "/m/messages");
    const focus = { broadcastId: "ann" };
    view.rerender(page(focus));
    await act(async () => {});
    expect(read).not.toHaveBeenCalled();
    window.history.replaceState({}, "", "/m/messages?broadcast=ann");
    view.rerender(page(focus, { path: "/m/messages?broadcast=ann", id: 7 }));
    await waitFor(() => expect(dialog()).toBeNull());
    await act(async () => {});
    expect(read).toHaveBeenCalledExactlyOnceWith("ann");
  });

  it("leaves an announcement opened meanwhile on screen when a first steward message settles late (#15236)", async () => {
    const first = Promise.withResolvers();
    const start = vi.fn(() => first.promise);
    const read = vi.fn();
    const page = (focus) => <MessagesView desktop alt={alt} data={taskData} focus={focus} onStartStewardConversation={start} onReadBroadcast={read}
      onReadConversation={vi.fn()} onSendTaskMessage={vi.fn()} />;
    const view = render(page({ startStewardUserId: "new", stewardName: "New committee member" }));
    const input = screen.getByPlaceholderText("What would you like help with?");
    fireEvent.change(input, { target: { value: "Hello" } });
    fireEvent.submit(input.closest("form"));
    expect(start).toHaveBeenCalled();
    view.rerender(page({ broadcastId: "ann" }));
    await act(async () => {});
    expect(read).toHaveBeenCalledWith("ann");
    await act(async () => first.resolve({ conversationId: "conv-1" }));
    expect(screen.getAllByText("Announcement body").length).toBeGreaterThan(0);
    expect(screen.queryByText("Text belonging to the prior private thread")).toBeNull();
  });

  it("still opens the new thread when nothing else was opened while a first steward message was sending (#15236)", async () => {
    const first = Promise.withResolvers();
    const start = vi.fn(() => first.promise);
    render(<MessagesView desktop alt={alt} data={taskData} focus={{ startStewardUserId: "new", stewardName: "New committee member" }} onStartStewardConversation={start}
      onReadConversation={vi.fn()} onSendTaskMessage={vi.fn()} />);
    const input = screen.getByPlaceholderText("What would you like help with?");
    fireEvent.change(input, { target: { value: "Hello" } });
    fireEvent.submit(input.closest("form"));
    await act(async () => first.resolve({ conversationId: "conv-1" }));
    expect(screen.getAllByText("Text belonging to the prior private thread").length).toBeGreaterThan(0);
  });

  // #15248 review P1s: a deferred announcement read never goes while the
  // announcement is hidden.
  function deferredBehindTask({ desktop = true } = {}) {
    const read = vi.fn();
    const readConversation = vi.fn();
    const threadsClient = { rpc: async (name) => ({ data: name.startsWith("count") ? 0 : { items: [], unreadCount: 0, hasMore: false } }) };
    const page = (focus, shown = taskData) => <MessagesView desktop={desktop} alt={alt} data={shown} focus={focus} onReadBroadcast={read}
      onReadConversation={readConversation} onSendTaskMessage={vi.fn()} replyThreadsClient={threadsClient} />;
    window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
    const view = render(page(null));
    expect(dialog()).toBeTruthy();
    window.history.replaceState({}, "", "/m/messages");
    return { read, readConversation, go: (...args) => view.rerender(page(...args)) };
  }
  const focusAnn = { broadcastId: "ann" };
  const noTaskNoAnn = { ...taskData, broadcasts: [], tasks: [] };
  const noTask = { ...taskData, tasks: [] };

  it("drops a deferred announcement read when the reader goes to Threads before it returns (#15248 review P1)", async () => {
    const { read, go } = deferredBehindTask();
    go(focusAnn);
    go(focusAnn, noTaskNoAnn);
    fireEvent.click(screen.getByRole("button", { name: /^Threads/i }));
    go(focusAnn, noTask);
    await act(async () => {});
    expect(document.querySelector(".reply-threads-page")).toBeTruthy();
    expect(read).not.toHaveBeenCalled();
  });

  it("holds a deferred announcement read while Contacts covers the pane, and sends it once Contacts closes (#15248 review P1)", async () => {
    const { read, go } = deferredBehindTask();
    go(focusAnn);
    go(focusAnn, noTaskNoAnn);
    fireEvent.click(screen.getByRole("button", { name: /Contacts/ }));
    go(focusAnn, noTask);
    await act(async () => {});
    expect(read).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith("ann"));
  });

  it.each(["Catch up", "Write to an officer", "Other campaigns"])("holds a deferred announcement read while %s covers the pane (#15248 delta review P1)", async (name) => {
    const read = vi.fn();
    const threadsClient = { rpc: async (rpc) => ({ data: rpc.startsWith("count") ? 0 : { items: [], unreadCount: 0, hasMore: false } }) };
    const page = (focus, shown = taskData) => <MessagesView desktop alt={alt} data={shown} focus={focus} onReadBroadcast={read} onReadConversation={vi.fn()}
      onSendTaskMessage={vi.fn()} replyThreadsClient={threadsClient} onCatchUpRead={vi.fn()} officerDirectoryApi={{ load: async () => ({ people: [] }) }}
      onStartOfficerConversation={vi.fn()} crossChapterApi={{ load: async () => ({ available: true, peers: [] }) }} />;
    window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
    const view = render(page(null));
    window.history.replaceState({}, "", "/m/messages");
    view.rerender(page(focusAnn));
    view.rerender(page(focusAnn, noTaskNoAnn));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: new RegExp(name, "i") }));
    await act(async () => {});
    view.rerender(page(focusAnn, noTask));
    await act(async () => {});
    expect(read).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith("ann"));
  });

  it("holds a deferred announcement read while a shell overlay makes the inbox inert, and sends it once the overlay goes (#15248 delta review 2 P1)", async () => {
    const read = vi.fn();
    const page = (focus, shown = taskData) => <div data-testid="shell"><MessagesView desktop alt={alt} data={shown} focus={focus}
      onReadBroadcast={read} onReadConversation={vi.fn()} onSendTaskMessage={vi.fn()} /></div>;
    window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
    const view = render(page(null));
    window.history.replaceState({}, "", "/m/messages");
    view.rerender(page(focusAnn));
    view.rerender(page(focusAnn, noTaskNoAnn));
    await act(async () => {});
    // The command palette, Notifications or Profile opens over the shell,
    // which makes the rest of the app inert.
    screen.getByTestId("shell").setAttribute("inert", "");
    view.rerender(page(focusAnn, noTask));
    await act(async () => {});
    expect(screen.getByTestId("shell")).toHaveAttribute("inert");
    expect(read).not.toHaveBeenCalled();
    // The overlay closes: the announcement is visible, and acknowledged once.
    screen.getByTestId("shell").removeAttribute("inert");
    await waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith("ann"));
  });

  it("never acknowledges a deferred announcement when a reminder link takes the reader elsewhere as it returns (#15248 delta review 3 P1)", async () => {
    const read = vi.fn();
    const page = (focus, shown = taskData, intent = null) => <MessagesView desktop alt={alt} data={shown} focus={focus} onReadBroadcast={read}
      onReadConversation={vi.fn()} onSendTaskMessage={vi.fn()} notificationOpenIntent={intent} />;
    window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
    const view = render(page(null));
    window.history.replaceState({}, "", "/m/messages");
    view.rerender(page(focusAnn));
    view.rerender(page(focusAnn, noTaskNoAnn));
    await act(async () => {});
    // In one render: the announcement returns and a reminder notice opens Messages on Reminders.
    window.history.replaceState({}, "", "/m/messages?filter=reminder");
    view.rerender(page(focusAnn, noTask, { path: "/m/messages?filter=reminder", id: 3 }));
    await act(async () => {});
    expect(read).not.toHaveBeenCalled();
  });

  it("never acknowledges a deferred announcement when a search result opens a conversation as it returns (#15248 delta review 4 P1)", async () => {
    const read = vi.fn();
    const page = (focus, shown = taskData) => <div data-testid="shell"><MessagesView desktop alt={alt} data={shown} focus={focus} onReadBroadcast={read}
      onReadConversation={vi.fn()} onSendTaskMessage={vi.fn()} /></div>;
    window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
    const view = render(page(null));
    window.history.replaceState({}, "", "/m/messages");
    view.rerender(page(focusAnn));
    view.rerender(page(focusAnn, noTaskNoAnn));
    await act(async () => {});
    // The command palette is open over the shell.
    screen.getByTestId("shell").setAttribute("inert", "");
    await act(async () => {});
    // In one moment: a conversation is picked, the palette closes, and the announcement returns.
    act(() => {
      view.rerender(page({ conversationId: "conv-1" }, noTask));
      screen.getByTestId("shell").removeAttribute("inert");
    });
    await act(async () => {});
    await act(async () => {});
    expect(read).not.toHaveBeenCalled();
    expect(screen.getAllByText("Text belonging to the prior private thread").length).toBeGreaterThan(0);
  });

  it("keeps a waiting announcement read through a link that cannot be resolved (#15278)", async () => {
    const read = vi.fn();
    const page = (focus, intent = null) => <MessagesView desktop alt={alt} data={taskData} focus={focus} onReadBroadcast={read}
      onReadConversation={vi.fn()} onSendTaskMessage={vi.fn()} notificationOpenIntent={intent} />;
    window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
    const view = render(page(null));
    window.history.replaceState({}, "", "/m/messages");
    view.rerender(page(focusAnn));
    await act(async () => {});
    expect(read).not.toHaveBeenCalled();
    // A link to a conversation this reader does not have changes nothing on screen.
    window.history.replaceState({}, "", "/m/messages?conversation=missing");
    view.rerender(page(focusAnn, { path: "/m/messages?conversation=missing", id: 4 }));
    await act(async () => {});
    expect(dialog()).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith("ann"));
  });

  it("sends no announcement read behind a task on a phone until the announcement is on top (#15248 review P1)", async () => {
    const { read, readConversation, go } = deferredBehindTask({ desktop: false });
    go({ conversationId: "conv-1", broadcastId: "ann" });
    await act(async () => {});
    expect(readConversation).not.toHaveBeenCalled();
    if (alt) {
      // The alternate shell keeps the task dialog in front: nothing is read yet.
      expect(dialog()).toBeTruthy();
      expect(read).not.toHaveBeenCalled();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      await waitFor(() => expect(dialog()).toBeNull());
    }
    await waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith("ann"));
  });

  it("acknowledges a mixed result held behind a task send once the task closes after the send (#15248 review)", async () => {
    const send = Promise.withResolvers();
    const read = vi.fn();
    const readConversation = vi.fn();
    const page = (focus) => <MessagesView desktop alt={alt} data={taskData} focus={focus} onReadBroadcast={read} onReadConversation={readConversation}
      onSendTaskMessage={() => send.promise} />;
    window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
    const view = render(page(null));
    window.history.replaceState({}, "", "/m/messages");
    const box = dialog().querySelector("textarea");
    fireEvent.change(box, { target: { value: "send now" } });
    fireEvent.submit(box.closest("form"));
    view.rerender(page({ conversationId: "conv-1", broadcastId: "ann" }));
    expect(read).not.toHaveBeenCalled();
    await act(async () => send.resolve({ id: "sent", body: "send now", createdAt: "2026-11-29T12:00:00Z" }));
    expect(dialog()).toBeTruthy();
    expect(read).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith("ann"));
    expect(readConversation).not.toHaveBeenCalled();
  });

  it("keeps the new reader's deferred announcement through a reader change in the same moment (#15248)", async () => {
    const reads = { "member-1": vi.fn(), "member-2": vi.fn() };
    const page = (focus, member = "member-1") => <MessagesView desktop alt={alt} data={{ ...taskData, member: { id: member } }} focus={focus}
      onReadBroadcast={reads[member]} onReadConversation={vi.fn()} onSendTaskMessage={vi.fn()} />;
    const view = render(page(null));
    openTask(view, (focus) => page(focus));
    // The reader changes as a result opens an announcement behind the task.
    view.rerender(page({ broadcastId: "ann" }, "member-2"));
    await act(async () => {});
    if (dialog()) {
      expect(reads["member-2"]).not.toHaveBeenCalled();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      await waitFor(() => expect(dialog()).toBeNull());
    }
    await waitFor(() => expect(reads["member-2"]).toHaveBeenCalledExactlyOnceWith("ann"));
    expect(reads["member-1"]).not.toHaveBeenCalled();
  });
});

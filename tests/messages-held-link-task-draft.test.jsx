import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { endMessageDraftSession, forgetOtherMembersDrafts } from "../src/lib/messageDrafts.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";

// BUG-UG-MESSAGES-HELD-LINK-REPLAY-LOSES-NEWER-TASK-DRAFT-20261221
// (#15235): a link or search result held behind a task send is replayed when
// the send confirms. Text typed in the task box meanwhile lives only in that
// dialog, so the replay waits for it: until it is sent, or the dialog is
// closed on purpose.

const data = {
  member: { id: "member-1" },
  conversations: [{
    id: "conv-1", sender: "Chapter steward", preview: "Preview of private thread", messages: [{
      id: "post-1", sender_kind: "steward", sender_name: "Chapter steward",
      body: "Text belonging to the steward thread", created_at: "2026-11-29T10:00:00.000Z",
    }],
  }],
  peerContact: { available: true, incoming: [], conversations: [] },
  product: { spaces: [] },
  tasks: [{ id: "task-1", title: "Translate notice", status: "in_progress", assigneeId: "member-1", createdBy: "other" }],
  taskMessages: [],
  broadcasts: [{ id: "ann", sender: "Officer", title: "Bulletin", body: "Announcement body", unread: true, publishedAt: "2026-11-29T11:00:00Z" }],
};

afterEach(() => {
  cleanup();
  endMessageDraftSession();
  forgetOtherMembersDrafts("no-member");
  clearDeviceParityState();
  window.history.replaceState({}, "", "/");
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe.each([false, true])("a held link and a newer task draft (alt=%s)", (alt) => {
  const dialog = () => screen.queryByRole("dialog", { name: "Translate notice" });
  const box = () => dialog().querySelector("textarea");
  const type = (value) => fireEvent.change(box(), { target: { value } });
  const submit = () => act(async () => { fireEvent.submit(box().closest("form")); });

  function setup(kind, { onRead = undefined } = {}) {
    const first = Promise.withResolvers();
    const read = vi.fn(onRead);
    const readConversation = vi.fn(onRead);
    const send = vi.fn().mockReturnValueOnce(first.promise);
    const page = (focus = null, intent = null) => <MessagesView desktop alt={alt} data={data} focus={focus} onReadBroadcast={read}
      onReadConversation={readConversation} onSendTaskMessage={send} notificationOpenIntent={intent} />;
    window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
    const view = render(page());
    const follow = (nonce = 1) => {
      if (kind === "link") {
        window.history.replaceState({}, "", "/m/messages?broadcast=ann");
        view.rerender(page(null, { path: "/m/messages?broadcast=ann", id: nonce }));
      } else {
        window.history.replaceState({}, "", "/m/messages");
        view.rerender(page({ conversationId: "conv-1", nonce }));
      }
    };
    const reopen = (nonce = 99) => {
      window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
      view.rerender(page(null, { path: "/m/messages?taskThread=task-1", id: nonce }));
    };
    return { first, read, send, follow, reopen };
  }

  it.each(["link", "focus"])("keeps text typed while a send waits when a held %s would close the task, and follows it after that text is sent", async (kind) => {
    const { first, read, send, follow } = setup(kind);
    const target = kind === "link" ? "Announcement body" : "Text belonging to the steward thread";
    type("My task message");
    await submit();
    expect(send).toHaveBeenCalledTimes(1);
    follow();
    expect(dialog()).toBeVisible();
    type("A separate unsent message");
    await act(async () => first.resolve({ id: "done-1", taskId: "task-1", body: "My task message" }));
    // The replay waits: the newer text is still there, nothing else opened.
    expect(dialog()).toBeVisible();
    expect(box()).toHaveValue("A separate unsent message");
    expect(read).not.toHaveBeenCalled();
    expect(screen.queryByText("Text belonging to the steward thread")).toBeNull();
    // Once that text is sent and confirmed, the held navigation applies.
    send.mockResolvedValueOnce({ id: "done-2", taskId: "task-1", body: "A separate unsent message" });
    await submit();
    expect(send).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(dialog()).toBeNull());
    expect(screen.getAllByText(target).length).toBeGreaterThan(0);
  });

  it("follows the held link when the reader closes the task on purpose, and holds a second link while the newer text waits", async () => {
    const { first, follow } = setup("link");
    type("My task message");
    await submit();
    follow(1);
    type("A separate unsent message");
    await act(async () => first.resolve({ id: "done-1", taskId: "task-1", body: "My task message" }));
    expect(box()).toHaveValue("A separate unsent message");
    // A second link with no send in flight still waits for that text.
    follow(2);
    await act(async () => {});
    expect(dialog()).toBeVisible();
    expect(box()).toHaveValue("A separate unsent message");
    // Closing the dialog is the reader's choice, asked first (#15727); the
    // link then applies.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: "Discard and close" }));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(screen.getAllByText("Announcement body").length).toBeGreaterThan(0);
  });

  it("still follows a held link at once when the send confirms with nothing new typed", async () => {
    const { first, follow } = setup("link");
    type("My task message");
    await submit();
    follow();
    expect(dialog()).toBeVisible();
    await act(async () => first.resolve({ id: "done-1", taskId: "task-1", body: "My task message" }));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(screen.getAllByText("Announcement body").length).toBeGreaterThan(0);
  });

  // #15245: text typed after the send confirmed but before the held
  // navigation's replay commits (a separate input event in between).
  it.each(["link", "focus"])("keeps text typed between the send's confirmation and the held %s's replay", async (kind) => {
    const { first, send, follow } = setup(kind);
    const target = kind === "link" ? "Announcement body" : "Text belonging to the steward thread";
    type("My task message");
    await submit();
    follow();
    const field = box();
    const previous = globalThis.IS_REACT_ACT_ENVIRONMENT;
    globalThis.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      await new Promise((done) => setImmediate(() => {
        first.resolve({ id: "done-1", taskId: "task-1", body: "My task message" });
        setImmediate(() => {
          if (field.isConnected) {
            Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(field, "Typed just after it was sent");
            field.dispatchEvent(new Event("input", { bubbles: true }));
          }
          done();
        });
      }));
      await new Promise((done) => setTimeout(done, 45));
    } finally {
      globalThis.IS_REACT_ACT_ENVIRONMENT = previous;
    }
    // The replay waited: the box keeps the text and nothing else opened.
    expect(field.isConnected).toBe(true);
    expect(box()).toHaveValue("Typed just after it was sent");
    expect(screen.queryByText("Text belonging to the steward thread")).toBeNull();
    // Sending it lets the held navigation apply.
    send.mockResolvedValueOnce({ id: "done-2", taskId: "task-1", body: "Typed just after it was sent" });
    await submit();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(screen.getAllByText(target).length).toBeGreaterThan(0);
  });

  // #15251 (class: a held replay still discarding task text).
  it.each(["link", "focus"])("keeps a retyped copy of the message just sent when a held %s replays (#15251)", async (kind) => {
    const { first, read, send, follow } = setup(kind);
    type("My task message");
    await submit();
    follow();
    // Cleared and typed again, word for word, while the first one sends.
    type("");
    type("My task message");
    await act(async () => first.resolve({ id: "done-1", taskId: "task-1", body: "My task message" }));
    expect(dialog()).toBeVisible();
    expect(box()).toHaveValue("My task message");
    expect(read).not.toHaveBeenCalled();
    send.mockResolvedValueOnce({ id: "done-2", taskId: "task-1", body: "My task message" });
    await submit();
    expect(send).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(dialog()).toBeNull());
  });

  it.each(["link", "focus"])("keeps text typed after the replay check but before the task closes, for the task's next opening (#15251)", async (kind) => {
    let field = null;
    const late = () => {
      if (!field?.isConnected) return;
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(field, "Typed as it closed");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const { first, follow, reopen } = setup(kind, { onRead: late });
    type("My task message");
    await submit();
    follow();
    field = box();
    // The replay goes ahead; text arrives after its check, before the close.
    await act(async () => first.resolve({ id: "done-1", taskId: "task-1", body: "My task message" }));
    await waitFor(() => expect(dialog()).toBeNull());
    reopen();
    await waitFor(() => expect(dialog()).toBeVisible());
    expect(box()).toHaveValue("Typed as it closed");
  });

  it.each(["link", "focus"])("send, confirm, replay and close with nothing new typed leaves an empty task box (#15251)", async (kind) => {
    const { first, follow, reopen } = setup(kind);
    type("My task message");
    await submit();
    follow();
    await act(async () => first.resolve({ id: "done-1", taskId: "task-1", body: "My task message" }));
    await waitFor(() => expect(dialog()).toBeNull());
    reopen();
    await waitFor(() => expect(dialog()).toBeVisible());
    expect(box()).toHaveValue("");
  });

  it("never carries kept text into the next draft session (#15251 review P1)", async () => {
    let field = null;
    const signOutThenType = () => {
      if (!field?.isConnected) return;
      endMessageDraftSession();
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(field, "Private text from the old session");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const { first, follow, reopen } = setup("link", { onRead: signOutThenType });
    type("My task message");
    await submit();
    follow();
    field = box();
    await act(async () => first.resolve({ id: "done-1", taskId: "task-1", body: "My task message" }));
    await waitFor(() => expect(dialog()).toBeNull());
    reopen();
    await waitFor(() => expect(dialog()).toBeVisible());
    expect(box()).toHaveValue("");
  });

  it("keeps nothing when the reader closes the task on purpose (#15251)", async () => {
    const { reopen } = setup("link");
    type("Typed and abandoned");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: "Discard and close" }));
    await waitFor(() => expect(dialog()).toBeNull());
    reopen();
    await waitFor(() => expect(dialog()).toBeVisible());
    expect(box()).toHaveValue("");
  });
});

// #15246 (class, with #15252): a held link or result never outlives what it
// protects. Erased text lets the reader's new choice apply, a replay that
// returned to the same task holds nothing later, and a hold never replays
// for another reader.
describe.each([false, true])("held navigation housekeeping (alt=%s)", (alt) => {
  const dialog = () => screen.queryByRole("dialog", { name: "Translate notice" });
  const box = () => dialog().querySelector("textarea");
  const type = (value) => fireEvent.change(box(), { target: { value } });
  const submit = () => act(async () => { fireEvent.submit(box().closest("form")); });

  function harness() {
    const first = Promise.withResolvers();
    const send = vi.fn(() => first.promise);
    const seen = [vi.fn(), vi.fn()];
    const read = [vi.fn(), vi.fn()];
    let focus = null;
    let intent = null;
    let reader = 0;
    const page = () => <MessagesView desktop alt={alt} data={reader ? { ...data, member: { id: "member-2" } } : data} focus={focus}
      onReadConversation={seen[reader]} onReadBroadcast={read[reader]} onSendTaskMessage={send} notificationOpenIntent={intent} />;
    const path = (query) => window.history.replaceState({}, "", `/m/messages${query}`);
    path("?taskThread=task-1");
    const view = render(page());
    const route = (kind) => {
      focus = kind === "focus" ? { conversationId: "conv-1" } : null;
      const query = kind === "task" ? "?taskThread=task-1" : kind === "link" ? "?broadcast=ann" : "";
      path(query);
      intent = kind !== "focus" ? { path: `/m/messages${query}`, id: (intent?.id || 0) + 1 } : null;
      view.rerender(page());
    };
    const switchReader = () => { reader = 1; view.rerender(page()); };
    const switchReaderAndRoute = (kind) => { reader = 1; route(kind); };
    const resolve = () => first.resolve({ id: "done-1", taskId: "task-1", body: "My task message" });
    const opened = (who = 0) => seen[who].mock.calls.length + read[who].mock.calls.length;
    return { first, send, route, switchReader, switchReaderAndRoute, resolve, opened, seen, read };
  }
  // The send confirms and its replay is queued; update runs before it commits.
  async function inGap(h, update) {
    await act(async () => { h.resolve(); await h.first.promise; await Promise.resolve(); update(); });
  }
  async function sentAndHeld(kind) {
    const h = harness();
    type("My task message");
    await submit();
    h.route(kind);
    expect(dialog()).toBeVisible();
    return h;
  }
  const other = (kind) => (kind === "link" ? "focus" : "link");
  async function keptBehind(kind) {
    const h = harness();
    type("My task message");
    await submit();
    h.route(kind);
    type("A newer note");
    await act(async () => h.resolve());
    expect(box()).toHaveValue("A newer note");
    expect(h.opened()).toBe(0);
    return h;
  }

  it.each(["link", "focus"])("lets a new choice apply once the kept text is erased, after a held %s (#15246)", async (kind) => {
    const h = await keptBehind(kind);
    type("");
    h.route(other(kind));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(h.opened()).toBe(1);
  });

  it.each(["link", "focus"])("still holds a new choice while the kept text after a held %s remains (#15246)", async (kind) => {
    const h = await keptBehind(kind);
    h.route(other(kind));
    await act(async () => {});
    expect(dialog()).toBeVisible();
    expect(box()).toHaveValue("A newer note");
    expect(h.opened()).toBe(0);
  });

  it.each(["link", "focus"])("holds nothing later after a %s replay returned to the same task (#15252)", async (kind) => {
    const h = harness();
    type("My task message");
    await submit();
    h.route(kind);
    // The replay is released, then the same task is chosen before it runs.
    await act(async () => { h.resolve(); h.route("task"); });
    expect(dialog()).toBeVisible();
    expect(h.opened()).toBe(0);
    type("A later note");
    h.send.mockRejectedValueOnce(new Error("refused"));
    await submit();
    expect(box()).toHaveValue("A later note");
    // With no send in flight and nothing kept for a replay, the new choice applies.
    h.route(other(kind));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(h.opened()).toBe(1);
  });

  it.each(["link", "focus"])("never replays a %s held for one reader to the next (#15246)", async (kind) => {
    const h = await keptBehind(kind);
    h.switchReader();
    await act(async () => {});
    expect(h.opened(1)).toBe(0);
    expect(h.opened(0)).toBe(0);
  });

  it.each(["link", "focus"])("keeps text typed as a held %s is replaced by the other kind during its replay (#15246 review P1)", async (kind) => {
    const h = await sentAndHeld(kind);
    await inGap(h, () => { h.route(other(kind)); type("A newer note"); });
    if (!dialog()) h.route("task");
    await waitFor(() => expect(dialog()).toBeVisible());
    expect(box()).toHaveValue("A newer note");
  });

  it.each(["link", "focus"])("never runs a %s replay queued for one reader after the reader changes in the same moment (#15246 review P2)", async (kind) => {
    const h = await sentAndHeld(kind);
    await inGap(h, () => h.switchReader());
    await act(async () => {});
    expect(h.opened(1)).toBe(0);
  });

  it.each(["link", "focus"])("opens the new reader's own choice made as a %s replay for the previous reader was pending (#15259)", async (kind) => {
    const h = await sentAndHeld(kind);
    await inGap(h, () => h.switchReaderAndRoute(other(kind)));
    await act(async () => {});
    // The new reader's destination opens; the previous reader's replay never runs.
    expect(h.opened(1)).toBe(1);
    expect(h.opened(0)).toBe(0);
    const shown = other(kind) === "link" ? h.read[1] : h.seen[1];
    expect(shown).toHaveBeenCalledTimes(1);
  });
});

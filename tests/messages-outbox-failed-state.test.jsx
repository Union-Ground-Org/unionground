// BUG-UG-MESSAGES-REPLIES-AND-NOTES-STALL-OR-FAIL-20261006: during the
// October 6 slowdown a member's follow-up, a steward's channel reply and a
// steward's private note failed with only a passing toast, so people could not
// tell whether anything was posted. Each composer now keeps the text, says
// beside its box that it was not sent, and offers one button that sends the
// same form again; a later success clears the notice.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

const NOT_SENT = "Not sent. Your text is still in the box.";
const timedOut = () => Object.assign(new Error("Request timed out"), { name: "TimeoutError" });
// #15727: no answer is not a refusal: after a dropped or timed-out send the line
// says it could not be confirmed, never Not sent. #15782: Send again repeats it
// under the key of the first try, which the server answers with the first message.
const UNCONFIRMED = "The connection dropped, so we could not confirm this went through. You can send it again. If it already arrived, it is not sent twice.";
// Changed words are a new message, so the line says to check first and offers nothing.
const CHECK_FIRST = "The connection dropped, so we could not confirm this was saved. Check whether it went through before you try again.";
const KEY = expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f-]{27}$/);
const dropped = () => new TypeError("Failed to fetch");
const gateway = () => Object.assign(new Error("Send message: upstream request timeout"), { status: 504 });
const refused = () => Object.assign(new Error("Send message: refused"), { code: "22023" });

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe("a member's message in a private conversation", () => {
  const conversation = { id: "conversation-1", sender: "Campaign committee member", initials: "CS", preview: "Earlier", dateLabel: "Now", unread: 0, messages: [] };

  function show(onSendMessage, lang = "en", desktop = true) {
    window.history.replaceState({}, "", "/m/messages?conversation=conversation-1");
    render(
      <LanguageProvider lang={lang}>
        <MessagesView
          data={{ member: { id: "member-1" }, conversations: [conversation], broadcasts: [], product: { spaces: [], documents: [] } }}
          desktop={desktop}
          onSendMessage={onSendMessage}
          onReadConversation={vi.fn().mockResolvedValue(null)}
          onReadBroadcast={vi.fn().mockResolvedValue(null)}
          onOpenTopics={vi.fn()}
        />
      </LanguageProvider>,
    );
  }

  it("says it was not sent, keeps the text, and sends it once more from one button", async () => {
    const onSendMessage = vi.fn().mockRejectedValueOnce(refused()).mockResolvedValueOnce({ messageId: "message-1" });
    show(onSendMessage);
    const box = await screen.findByRole("textbox", { name: "Write a message…" });
    fireEvent.change(box, { target: { value: "Following up on the overtime dates" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(NOT_SENT);
    expect(box).toHaveValue("Following up on the overtime dates");
    fireEvent.click(within(alert).getByRole("button", { name: "Send again" }));
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(2));
    expect(onSendMessage).toHaveBeenNthCalledWith(2, "conversation-1", "Following up on the overtime dates", false, null, KEY);
    await waitFor(() => expect(screen.queryByText(NOT_SENT)).toBeNull());
    expect(box).toHaveValue("");
  });

  // The notice outlived the text it describes.
  it("drops the notice when the box is emptied or a quick reply replaces the text", async () => {
    show(vi.fn().mockRejectedValue(refused()));
    const box = await screen.findByRole("textbox", { name: "Write a message…" });
    fireEvent.change(box, { target: { value: "Following up on the overtime dates" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(NOT_SENT);
    fireEvent.change(box, { target: { value: "" } });
    expect(screen.queryByText(NOT_SENT)).toBeNull();
    fireEvent.change(box, { target: { value: "Following up on the overtime dates" } });
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_SENT);
    fireEvent.click(screen.getByRole("button", { name: "Thank you" }));
    expect(screen.queryByText(NOT_SENT)).toBeNull();
  });

  it("does not claim the text is in the box when a newer draft replaced it during the send", async () => {
    let fail;
    const onSendMessage = vi.fn(() => new Promise((_, reject) => { fail = reject; }));
    show(onSendMessage);
    const box = await screen.findByRole("textbox", { name: "Write a message…" });
    fireEvent.change(box, { target: { value: "Following up on the overtime dates" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.change(box, { target: { value: "On my way" } });
    fail(refused());
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    expect(box).toHaveValue("On my way");
    expect(screen.queryByText(NOT_SENT)).toBeNull();
  });

  it("does not carry a phone dialog's failure into the next conversation", async () => {
    const second = { ...conversation, id: "conversation-2", sender: "Second Steward", preview: "Other" };
    const props = {
      data: { member: { id: "member-1" }, conversations: [conversation, second], broadcasts: [], product: { spaces: [], documents: [] } },
      onSendMessage: vi.fn().mockRejectedValue(refused()),
      onReadConversation: vi.fn().mockResolvedValue(null),
      onReadBroadcast: vi.fn().mockResolvedValue(null),
      onOpenTopics: vi.fn(),
    };
    window.history.replaceState({}, "", "/m/messages");
    const view = render(<LanguageProvider lang="en"><MessagesView {...props} focus={{ view: "messages", conversationId: "conversation-1", nonce: 1 }} /></LanguageProvider>);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Write a message…" }), { target: { value: "First thread text" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(await within(dialog).findByText(NOT_SENT)).toBeInTheDocument();
    view.rerender(<LanguageProvider lang="en"><MessagesView {...props} focus={{ view: "messages", conversationId: "conversation-2", nonce: 2 }} /></LanguageProvider>);
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("Second Steward"));
    expect(screen.queryByText(NOT_SENT)).toBeNull();
  });

  it.each([
    ["dropped", dropped, true], ["timed out", timedOut, true], ["met a gateway timeout", gateway, true],
    ["dropped", dropped, false], ["timed out", timedOut, false], ["met a gateway timeout", gateway, false],
  ])("says a send that %s could not be confirmed, never Not sent (desktop: %s, %s)", async (_kind, lost, desktop) => {
    const onSendMessage = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValueOnce({ messageId: "message-1" });
    show(onSendMessage, "en", desktop);
    const box = await screen.findByRole("textbox", { name: "Write a message…" });
    fireEvent.change(box, { target: { value: "Following up on the overtime dates" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(UNCONFIRMED);
    expect(screen.queryByText(NOT_SENT)).toBeNull();
    expect(box).toHaveValue("Following up on the overtime dates");
    fireEvent.click(within(alert).getByRole("button", { name: "Send again" }));
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(box).toHaveValue(""));
    expect(screen.queryByRole("alert")).toBeNull();
    const [first, second] = onSendMessage.mock.calls;
    expect(first).toEqual(["conversation-1", "Following up on the overtime dates", false, null, KEY]);
    expect(second).toEqual(first);
  });

  it("says to check first and offers no Send again once the words are changed, and offers it again when they are changed back", async () => {
    const onSendMessage = vi.fn().mockRejectedValue(dropped());
    show(onSendMessage);
    const box = await screen.findByRole("textbox", { name: "Write a message…" });
    const send = async (times) => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(times));
      expect(await screen.findByRole("alert")).toHaveTextContent(UNCONFIRMED);
    };
    fireEvent.change(box, { target: { value: "Following up" } });
    await send(1);
    fireEvent.change(box, { target: { value: "Following up today" } });
    expect(screen.getByRole("alert")).toHaveTextContent(CHECK_FIRST);
    expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
    await send(2);
    fireEvent.change(box, { target: { value: "Following up " } });
    await send(3);
    const keys = onSendMessage.mock.calls.map((call) => call[4]);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]);
    fireEvent.change(box, { target: { value: "" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("never takes a later message with the same words for the one whose answer was lost", async () => {
    const onSendMessage = vi.fn().mockRejectedValueOnce(dropped()).mockResolvedValue({ messageId: "message-1" });
    show(onSendMessage);
    const box = await screen.findByRole("textbox", { name: "Write a message…" });
    for (const [times, words] of [[1, "Yes"], [2, "Yes, Tuesday"], [3, "Yes"]]) {
      fireEvent.change(box, { target: { value: words } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(times));
      await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    }
    expect(new Set(onSendMessage.mock.calls.map((call) => call[4])).size).toBe(3);
  });

  it("starts a new message after the box was emptied, or once the first was confirmed (#15782)", async () => {
    const onSendMessage = vi.fn().mockRejectedValueOnce(dropped()).mockResolvedValue({ messageId: "message-1" });
    show(onSendMessage);
    const box = await screen.findByRole("textbox", { name: "Write a message…" });
    const send = async (times) => {
      fireEvent.change(box, { target: { value: "Thank you" } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(times));
      await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    };
    await send(1);
    // Emptying the box after checking ends the line, and that message.
    fireEvent.change(box, { target: { value: "" } });
    expect(screen.queryByRole("alert")).toBeNull();
    await send(2);
    await send(3);
    expect(new Set(onSendMessage.mock.calls.map((call) => call[4])).size).toBe(3);
  });

  it("says the same in Spanish", async () => {
    show(vi.fn().mockRejectedValue(refused()), "es");
    const box = await screen.findByRole("textbox", { name: "Escribe un mensaje…" });
    fireEvent.change(box, { target: { value: "Seguimiento" } });
    fireEvent.submit(box.closest("form"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No se envió. Tu texto sigue en el cuadro.");
    expect(within(alert).getByRole("button", { name: "Enviar de nuevo" })).toBeInTheDocument();
  });
});

describe("a scheduled send with no answer", () => {
  it("reads the member's conversation again and keeps the text", async () => {
    window.history.replaceState({}, "", "/m/messages?conversation=conversation-1");
    const messagingApi = { schedule: vi.fn().mockRejectedValue(dropped()), reloadConversations: vi.fn(async () => {}) };
    render(<LanguageProvider lang="en"><MessagesView desktop messagingApi={messagingApi} onNotice={vi.fn()} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()}
      data={{ member: { id: "member-1" }, conversations: [{ id: "conversation-1", sender: "Campaign committee member", initials: "CS", messages: [] }], broadcasts: [], product: { spaces: [], documents: [] } }} /></LanguageProvider>);
    const box = await screen.findByRole("textbox", { name: "Write a message…" });
    fireEvent.change(document.querySelector('input[type="datetime-local"]'), { target: { value: "2099-11-10T09:00" } });
    fireEvent.change(box, { target: { value: "For later" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(UNCONFIRMED);
    expect(box).toHaveValue("For later");
    expect(messagingApi.reloadConversations).toHaveBeenCalledTimes(1);
  });
});

describe("a member's first message", () => {
  it.each([["dropped", dropped, UNCONFIRMED], ["timed out", timedOut, UNCONFIRMED], ["was refused", refused, "The conversation couldn't be started. Your message is still here; try again."]])(
    "says what is known when it %s", async (_kind, failure, line) => {
      const onStartConversation = vi.fn().mockRejectedValue(failure());
      render(<LanguageProvider lang="en"><MessagesView desktop onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()}
        data={{ member: { id: "member-1" }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] } }}
        onStartConversation={onStartConversation} /></LanguageProvider>);
      const box = screen.getByRole("textbox", { name: "First message to your committee contact" });
      fireEvent.change(box, { target: { value: "My first question" } });
      fireEvent.submit(box.closest("form"));
      expect(await screen.findByRole("alert")).toHaveTextContent(line);
      expect(box).toHaveValue("My first question");
      // The same words go again under the same key; an emptied box ends it (#15782).
      const submit = async (times) => {
        await waitFor(() => expect(box).toBeEnabled());
        fireEvent.submit(box.closest("form"));
        await waitFor(() => expect(onStartConversation).toHaveBeenCalledTimes(times));
      };
      await submit(2);
      await waitFor(() => expect(box).toBeEnabled());
      fireEvent.change(box, { target: { value: "" } });
      fireEvent.change(box, { target: { value: "My first question" } });
      await submit(3);
      const keys = onStartConversation.mock.calls.map((call) => call[1]);
      expect(keys).toEqual([KEY, keys[0], KEY]);
      expect(keys[2]).not.toBe(keys[0]);
      fireEvent.change(box, { target: { value: "" } });
    });
});

// #16467: a post with no answer may have arrived. It goes again under its key.
const UNSURE = /could not confirm this went through\. You can send it again\. If it already arrived, it is not sent twice\./;

describe("a reply in a chapter channel thread", () => {
  const thread = { id: "thread-1", title: "Overtime scheduling", kind: "issue", status: "open", space_id: "space-1", posts: [{ id: "post-1", thread_id: "thread-1", author_id: "user-2", body: "Initial report", created_at: "2026-07-27T12:00:00Z" }] };
  const hubData = {
    member: { id: "user-1", initials: "MV", fullName: "Worker Voice" },
    roles: ["steward"], conversations: [], broadcasts: [],
    product: { spaces: [{ id: "space-1", name: "Workplace issues", description: "", visibility: "chapter", threads: [thread] }], documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [] },
  };

  it("leaves the reply in the box, enables Reply again, and says it could not be confirmed", async () => {
    const created = { id: "post-2", thread_id: "thread-1", author_id: "user-1", body: "We should file", created_at: "2026-07-27T13:00:00Z" };
    const onSendPost = vi.fn().mockRejectedValueOnce(timedOut()).mockResolvedValueOnce(created);
    render(<LanguageProvider lang="en"><ProductHubView data={hubData} onSendPost={onSendPost} onCreateTask={vi.fn()} onCreateSpace={vi.fn()} onCreateThread={vi.fn()} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: /Overtime scheduling/ }));
    const dialog = await screen.findByRole("dialog", { name: "Overtime scheduling" });
    const box = within(dialog).getByRole("textbox", { name: "Reply" });
    fireEvent.change(box, { target: { value: "We should file" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reply" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(UNSURE);
    expect(box).toHaveValue("We should file");
    expect(within(dialog).getByRole("button", { name: "Reply" })).toBeEnabled();
    fireEvent.click(within(alert).getByRole("button", { name: "Send again" }));
    await waitFor(() => expect(onSendPost).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(dialog).queryByText(UNSURE)).toBeNull());
    expect(box).toHaveValue("");
  });

  it("does not say the reply is in the box after it was cleared during the send", async () => {
    let fail;
    const onSendPost = vi.fn(() => new Promise((_resolve, reject) => { fail = reject; }));
    render(<LanguageProvider lang="en"><ProductHubView data={hubData} onSendPost={onSendPost} onCreateTask={vi.fn()} onCreateSpace={vi.fn()} onCreateThread={vi.fn()} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: /Overtime scheduling/ }));
    const dialog = await screen.findByRole("dialog", { name: "Overtime scheduling" });
    const box = within(dialog).getByRole("textbox", { name: "Reply" });
    fireEvent.change(box, { target: { value: "We should file" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(onSendPost).toHaveBeenCalledTimes(1));
    fireEvent.change(box, { target: { value: "" } });
    fail(timedOut());
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Reply" })).toBeEnabled());
    expect(within(dialog).queryByText(UNSURE)).toBeNull();
  });

  // Replacement text is not the reply that failed.
  it("does not put the notice beside different text typed during or after the send", async () => {
    let fail;
    const onSendPost = vi.fn(() => new Promise((_resolve, reject) => { fail = reject; }));
    render(<LanguageProvider lang="en"><ProductHubView data={hubData} onSendPost={onSendPost} onCreateTask={vi.fn()} onCreateSpace={vi.fn()} onCreateThread={vi.fn()} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: /Overtime scheduling/ }));
    const dialog = await screen.findByRole("dialog", { name: "Overtime scheduling" });
    const box = within(dialog).getByRole("textbox", { name: "Reply" });
    fireEvent.change(box, { target: { value: "We should file" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(onSendPost).toHaveBeenCalledTimes(1));
    fireEvent.change(box, { target: { value: "Hold off, I will call them" } });
    fail(timedOut());
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Reply" })).toBeEnabled());
    expect(within(dialog).queryByText(UNSURE)).toBeNull();
    fireEvent.change(box, { target: { value: "We should file" } });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(UNSURE);
    fireEvent.change(box, { target: { value: "We should file today" } });
    expect(within(dialog).queryByText(UNSURE)).toBeNull();
  });

  it("clears the notice when the next attempt is a /remind that succeeds", async () => {
    const onSendPost = vi.fn().mockRejectedValueOnce(timedOut());
    const messagingApi = { channelPostingRules: async () => ({ "space-1": { mode: "members", refusal: null } }), remindHere: vi.fn().mockResolvedValue({ id: "r-1", coalesced: false }) };
    render(<LanguageProvider lang="en"><ProductHubView data={hubData} onSendPost={onSendPost} messagingApi={messagingApi} onNotice={vi.fn()} onCreateTask={vi.fn()} onCreateSpace={vi.fn()} onCreateThread={vi.fn()} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: /Overtime scheduling/ }));
    const dialog = await screen.findByRole("dialog", { name: "Overtime scheduling" });
    const box = within(dialog).getByRole("textbox", { name: "Reply" });
    fireEvent.change(box, { target: { value: "We should file" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reply" }));
    expect(await within(dialog).findByText(UNSURE)).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "/remind here in 2h bring the overtime binder" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(messagingApi.remindHere).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(box).toHaveValue(""));
    expect(within(dialog).queryByText(UNSURE)).toBeNull();
  });
});

describe("a steward's reply and private note", () => {
  function desk() {
    return {
      queue: [],
      threads: [{
        id: "conv-1", memberName: "Renata Cole", memberInitials: "RC", preview: "Newest from Renata", updatedAt: "2026-07-21T09:00:00Z", awaitingReply: true,
        messages: [{ id: "m-new", conversation_id: "conv-1", sender_kind: "member", sender_name: "Renata Cole", body: "Newest from Renata", created_at: "2026-07-21T09:00:00Z" }],
      }],
      broadcasts: [], formsInbox: [],
      kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 1, broadcasts30d: 0 },
    };
  }

  async function openThread(api, { lang = "en", onNotice = () => {} } = {}) {
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} /></LanguageProvider>);
    fireEvent.click(await screen.findByText("Newest from Renata"));
    return screen.findByRole("dialog", { name: "Renata Cole" });
  }

  it.each([["dropped", dropped], ["timed out", timedOut], ["met a gateway timeout", gateway]])("says a reply that %s could not be confirmed, and reads the conversation to show whether it arrived", async (_kind, lost) => {
    const stored = desk().threads[0].messages;
    const api = {
      loadDesk: vi.fn(async () => desk()),
      listScheduled: vi.fn().mockResolvedValue([]),
      loadThreadMessages: vi.fn(async () => ({ messages: [...stored], earlierCursor: null, total: stored.length })),
      // The reply was saved, and its answer was lost.
      reply: vi.fn(async (_id, body) => {
        stored.push({ id: "m-reply", conversation_id: "conv-1", sender_kind: "steward", sender_name: "Sam Ortiz", body, created_at: "2026-07-21T10:00:00Z" });
        throw lost();
      }),
    };
    const dialog = await openThread(api);
    const box = within(dialog).getByPlaceholderText("Reply as Committee…");
    fireEvent.change(box, { target: { value: "I'll call you at noon" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send reply" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(UNCONFIRMED);
    expect(box).toHaveValue("I'll call you at noon");
    expect(await within(dialog).findByText("I'll call you at noon", { selector: "article p" })).toBeInTheDocument();
    expect(api.reply).toHaveBeenCalledTimes(1);
    // Sent again, it is the same reply: the server answers with the first (#15782).
    api.reply.mockResolvedValueOnce({ conversationId: "conv-1", messageId: "m-reply" });
    fireEvent.click(within(await within(dialog).findByRole("alert")).getByRole("button", { name: "Send again" }));
    await waitFor(() => expect(box).toHaveValue(""));
    expect(api.reply.mock.calls).toEqual([["conv-1", "I'll call you at noon", KEY], api.reply.mock.calls[0]]);
    expect(within(dialog).getAllByText("I'll call you at noon", { selector: "article p" })).toHaveLength(1);
  });

  it("keeps the conversation as it was when it cannot be read after a reply with no answer", async () => {
    const stored = desk().threads[0].messages;
    const api = {
      loadDesk: vi.fn(async () => desk()),
      listScheduled: vi.fn().mockResolvedValue([]),
      loadThreadMessages: vi.fn().mockResolvedValueOnce({ messages: stored, earlierCursor: null, total: 1 }).mockRejectedValue(dropped()),
      reply: vi.fn().mockRejectedValue(dropped()),
    };
    const dialog = await openThread(api);
    await within(dialog).findByText("Newest from Renata", { selector: "article p" });
    fireEvent.change(within(dialog).getByPlaceholderText("Reply as Committee…"), { target: { value: "I'll call you at noon" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send reply" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(UNCONFIRMED);
    await waitFor(() => expect(api.loadThreadMessages).toHaveBeenCalledTimes(2));
    expect(within(dialog).getByText("Newest from Renata", { selector: "article p" })).toBeInTheDocument();
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
  });

  it("explains a private-note timeout and keeps the note available to retry", async () => {
    const api = {
      loadDesk: vi.fn(async () => desk()),
      listScheduled: vi.fn().mockResolvedValue([]),
      listContactNotes: vi.fn().mockResolvedValue([]),
      createContactNote: vi.fn().mockRejectedValueOnce(timedOut()).mockResolvedValueOnce({ id: "note-1" }),
    };
    const dialog = await openThread(api);
    const note = within(dialog).getByPlaceholderText("Add a staff-only contact note…");
    fireEvent.change(note, { target: { value: "Prefers calls after 3 PM" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save private note" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("The connection took too long.");
    expect(note).toHaveValue("Prefers calls after 3 PM");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.createContactNote).toHaveBeenCalledTimes(2));
    expect(api.createContactNote).toHaveBeenNthCalledWith(2, "conv-1", "Prefers calls after 3 PM", null);
    expect(await within(dialog).findByText("Private contact note saved")).toHaveAttribute("aria-live", "polite");
    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull());
  });

  it.each([
    ["en", "Add a staff-only contact note…", "Save private note", "Private contact note saved"],
    ["es", "Agrega una nota de contacto solo para el personal…", "Guardar nota privada", "Nota privada de contacto guardada"],
  ])("confirms a private note beside Save while the conversation is open in %s", async (lang, placeholder, label, confirmation) => {
    const api = {
      loadDesk: vi.fn(async () => desk()),
      listContactNotes: vi.fn().mockResolvedValue([]),
      createContactNote: vi.fn().mockResolvedValue({ id: "note-1" }),
    };
    const onNotice = vi.fn();
    const dialog = await openThread(api, { lang, onNotice });
    const note = within(dialog).getByPlaceholderText(placeholder);
    const save = within(dialog).getByRole("button", { name: label });
    fireEvent.change(note, { target: { value: "Fictional contact note" } });
    save.focus();
    fireEvent.click(save);
    const receipt = await within(dialog).findByText(confirmation);
    expect(receipt).toHaveAttribute("aria-live", "polite");
    expect(save.closest("form").nextElementSibling).toBe(receipt);
    expect(save).toHaveFocus();
    expect(note).toHaveValue("");
    expect(onNotice).not.toHaveBeenCalled();
    expect(api.listContactNotes).toHaveBeenCalledTimes(2);
    fireEvent.change(note, { target: { value: "Next note" } });
    expect(receipt).toBeEmptyDOMElement();
  });

  it("holds the window while a note is being saved, and confirms it once, beside Save", async () => {
    const pending = Promise.withResolvers();
    const api = {
      loadDesk: vi.fn(async () => desk()),
      listContactNotes: vi.fn().mockResolvedValue([]),
      createContactNote: vi.fn().mockReturnValue(pending.promise),
    };
    const onNotice = vi.fn();
    const dialog = await openThread(api, { onNotice });
    fireEvent.change(within(dialog).getByPlaceholderText("Add a staff-only contact note…"), { target: { value: "Fictional contact note" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save private note" }));
    await waitFor(() => expect(api.createContactNote).toHaveBeenCalledOnce());
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    // What is being saved can no longer be discarded (#15727).
    expect(await within(dialog).findByText(/^Still being sent or saved\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Discard and close" })).toBeNull();
    await act(async () => pending.resolve({ id: "note-1" }));
    expect(await within(dialog).findByText("Private contact note saved")).toHaveAttribute("aria-live", "polite");
    expect(onNotice).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => { fireEvent.transitionEnd(dialog.parentElement ?? document.body); expect(dialog).not.toBeInTheDocument(); });
  });
});

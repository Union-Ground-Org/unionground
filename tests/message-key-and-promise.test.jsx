// #15782, the gate on #16693: the line "it is not sent twice" and the key it
// rests on end together, and a repeated scheduled send that is already over
// never says "Message scheduled". The server double keeps the rule of
// 20261221067124, with the status a scheduled row has by then.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import * as memberApi from "../src/lib/memberApi.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

const WORDS = "Bring the log";
const at = "2026-08-12T19:30:00.000Z";
function keyedServer() {
  const stored = [];
  const calls = [];
  let lose = 1;
  const rpc = async (name, args) => {
    calls.push({ name, key: args.p_operation_id });
    let row = stored.find((item) => item.key === args.p_operation_id);
    if (!row) {
      row = { key: args.p_operation_id, id: `saved-${stored.length + 1}`, body: args.p_body ?? "Shared resource", scheduled_for: args.p_scheduled_for?.replace(".000Z", "+00:00"), document: args.p_document_id, status: "pending" };
      stored.push(row);
    }
    if (lose > 0) { lose -= 1; return { data: null, error: { message: "TypeError: Failed to fetch", details: "", hint: "", code: "" } }; }
    return { data: name === "schedule_member_message" ? { id: row.id, status: row.status } : { conversationId: "conversation-1", messageId: row.id, stewardUserId: args.p_steward_user_id }, error: null };
  };
  return { client: { rpc }, stored, calls, loseNext: () => { lose = 1; }, scheduled: () => stored.filter((row) => row.status === "pending" && row.scheduled_for) };
}

beforeEach(() => { localStorage.clear(); endMessageDraftSession(); });
afterEach(() => { cleanup(); endMessageDraftSession(); window.history.replaceState({}, "", "/"); });

describe.each(["en", "es"])("the promise and the key (%s)", (lang) => {
  const copy = (key, values) => t(lang, key, values);
  const promise = copy("offline.unconfirmedMessage");
  const type = (box, value) => fireEvent.change(box, { target: { value } });
  const line = () => document.querySelector(".composer-not-sent, .inbox-first [role=alert]")?.textContent ?? "";
  const conversation = { id: "conversation-1", counterpartRole: "steward", sender: "Example Steward", initials: "ES", preview: "", dateLabel: "", unread: 0 };

  // ---- the Steward desk
  const item = { kind: "form", id: "form-a", title: "Shared service request", status: "submitted" };
  const items = () => ({ scopeKey: "scope", cards: vi.fn(async () => ({ cards: [] })), items: vi.fn(async () => ({ items: [item], nextCursor: null })), send: vi.fn() });
  async function desk(server = keyedServer()) {
    const notices = [];
    const messages = [{ id: "m-new", conversation_id: "conv-1", sender_kind: "member", sender_name: "Renata Cole", body: "Newest from Renata", created_at: at }];
    const api = {
      loadDesk: vi.fn(async () => ({ queue: [], broadcasts: [], formsInbox: [], kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 1, broadcasts30d: 0 },
        threads: [{ id: "conv-1", memberName: "Renata Cole", memberInitials: "RC", preview: "Newest from Renata", updatedAt: at, awaitingReply: true, messages }] })),
      loadThreadMessages: vi.fn(async () => ({ messages, earlierCursor: null, total: 1 })),
      listScheduled: vi.fn(async () => server.scheduled()),
      cancelScheduled: vi.fn(async (id) => { server.stored.find((row) => row.id === id).status = "cancelled"; }),
      reply: (...args) => memberApi.sendStewardReply(server.client, ...args),
      schedule: (...args) => memberApi.scheduleMemberMessage(server.client, ...args),
      sendResource: (...args) => memberApi.sendStewardResource(server.client, ...args),
    };
    render(<LanguageProvider lang={lang}><StewardView conversationItemsApi={items()} data={{ member: { id: "steward-1", initials: "SO" }, product: { documents: [{ id: "document-1", title: "Handbook", status: "published", visibility: "chapter" }] } }} api={api} onNotice={(text) => notices.push(text)} /></LanguageProvider>);
    fireEvent.click(await screen.findByText("Newest from Renata"));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    const box = within(dialog).getByPlaceholderText(copy("steward.threadPlaceholder"));
    return { server, notices, box, form: box.form, time: box.form.querySelector('input[type="datetime-local"]'), select: box.form.querySelector("select"), root: dialog };
  }
  // ---- the member's conversation
  async function member(server = keyedServer(), { onSend, sendItem } = {}) {
    const notices = [];
    const messagingApi = {
      reloadConversations: vi.fn(async () => draw(server.scheduled().map((row) => ({ ...row, conversation_id: "conversation-1" })))),
      cancelScheduled: vi.fn(async (id) => { server.stored.find((row) => row.id === id).status = "cancelled"; }),
      schedule: (...args) => memberApi.scheduleMemberMessage(server.client, ...args),
      sendResource: (...args) => memberApi.sendMemberResource(server.client, ...args),
    };
    const itemsApi = { ...items(), ...(sendItem && { send: sendItem }) };
    const view = render(<div />);
    const draw = (scheduled = []) => view.rerender(<LanguageProvider lang={lang}><MessagesView desktop conversationItemsApi={itemsApi} messagingApi={messagingApi} onNotice={(text) => notices.push(text)} onReadConversation={vi.fn(async () => null)} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()}
      onSendMessage={onSend ?? ((id, body, _inline, _item, key) => memberApi.sendMemberMessage(server.client, id, body, key))}
      data={{ member: { id: "member-1" }, conversations: [{ ...conversation, messages: [], scheduled }], broadcasts: [], product: { spaces: [], documents: [{ id: "document-1", title: "Handbook", status: "published" }] } }} /></LanguageProvider>);
    window.history.replaceState({}, "", "/m/messages?conversation=conversation-1");
    draw();
    const box = await screen.findByPlaceholderText(copy("inbox.composerPlaceholder"));
    return { server, notices, box, form: box.form, time: box.form.querySelector('input[type="datetime-local"]'), select: box.form.querySelector("select"), root: document.body };
  }
  const submit = async (page) => { await act(async () => { fireEvent.submit(page.form); }); await waitFor(() => expect(page.box).toBeEnabled()); };
  const pages = [["the member's conversation", member], ["the Steward desk", desk]];

  it.each(pages)("end together on %s when the box is emptied", async (_name, open) => {
    const page = await open();
    type(page.box, WORDS);
    await submit(page);
    await waitFor(() => expect(line()).toContain(promise));
    type(page.box, "");
    type(page.box, WORDS);
    expect(line()).not.toContain(promise);
    expect(screen.queryByRole("button", { name: copy("inbox.notSentRetry") })).toBeNull();
    await submit(page);
    await waitFor(() => expect(page.server.calls).toHaveLength(2));
    expect(page.server.calls[1].key).not.toBe(page.server.calls[0].key);
  });

  // #16797: other words were sent after the lost answer. The first ones, written
  // again while those are on their way, are still the same message.
  it("stay with a message in the member's conversation that is written again while other words are sent", async () => {
    const server = keyedServer();
    let release = null;
    const page = await member(server, { onSend: async (id, body, _inline, _item, key) => {
      if (body !== WORDS) await new Promise((resolve) => { release = resolve; });
      return memberApi.sendMemberMessage(server.client, id, body, key);
    } });
    type(page.box, WORDS);
    await submit(page);
    await waitFor(() => expect(line()).toContain(promise));
    type(page.box, "Who has the keys?");
    await act(async () => { fireEvent.submit(page.form); });
    await waitFor(() => expect(release).not.toBeNull());
    type(page.box, WORDS);
    await act(async () => { release(); });
    await waitFor(() => expect(server.calls).toHaveLength(2));
    expect(page.box).toHaveValue(WORDS);
    await submit(page);
    await waitFor(() => expect(server.calls).toHaveLength(3));
    expect(server.calls[2].key).toBe(server.calls[0].key);
    expect(server.stored).toHaveLength(2);
  });

  it("stay with a message that is written again while other words go with a form", async () => {
    const server = keyedServer();
    let release = null;
    const page = await member(server, { sendItem: ({ body }) => new Promise((resolve) => { release = () => resolve({ message: { id: "with-form", conversation_id: "conversation-1", sender_kind: "member", sender_name: "Example", body, created_at: at } }); }) });
    type(page.box, WORDS);
    await submit(page);
    await waitFor(() => expect(line()).toContain(promise));
    type(page.box, "Who has the keys?");
    fireEvent.click(within(page.form).getByRole("button", { name: lang === "es" ? "Adjuntar una tarea o formulario" : "Attach a task or form" }));
    fireEvent.click(await screen.findByRole("button", { name: /Shared service request/ }));
    await waitFor(() => expect(within(page.form).getByRole("button", { name: lang === "es" ? "Quitar elemento adjunto" : "Remove attached item" })).toBeInTheDocument());
    await act(async () => { fireEvent.submit(page.form); });
    expect(release).not.toBeNull();
    type(page.box, WORDS);
    await act(async () => { release(); });
    expect(page.box).toHaveValue(WORDS);
    await submit(page);
    await waitFor(() => expect(server.calls).toHaveLength(2));
    expect(server.calls[1].key).toBe(server.calls[0].key);
    expect(server.stored).toHaveLength(1);
  });

  it.each(pages)("end on %s when a form is attached to the same words", async (_name, open) => {
    const page = await open();
    type(page.box, WORDS);
    await submit(page);
    await waitFor(() => expect(line()).toContain(promise));
    fireEvent.click(within(page.form).getByRole("button", { name: lang === "es" ? "Adjuntar una tarea o formulario" : "Attach a task or form" }));
    fireEvent.click(await screen.findByRole("button", { name: /Shared service request/ }));
    await waitFor(() => expect(within(page.form).getByRole("button", { name: lang === "es" ? "Quitar elemento adjunto" : "Remove attached item" })).toBeInTheDocument());
    expect(line()).toBe(copy("offline.unconfirmed"));
  });

  function firstForm(server, { conversations = [], organizationId = "union-a", focus = null, unions = null, view = null } = {}) {
    const page = <LanguageProvider lang={lang}><MessagesView desktop focus={focus} memberUnions={unions} onReadConversation={vi.fn(async () => null)} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()}
      data={{ member: { id: "member-1", organizationId }, conversations, broadcasts: [], product: { spaces: [], documents: [] } }}
      onSendMessage={(id, body, _inline, _item, key) => memberApi.sendMemberMessage(server.client, id, body, key)}
      onStartConversation={(body, key) => memberApi.startMemberConversation(server.client, body, key)}
      onStartStewardConversation={(id, body, key) => memberApi.startMemberStewardConversation(server.client, id, body, key)} /></LanguageProvider>;
    if (view) { view.rerender(page); return view; }
    return render(page);
  }
  const first = () => screen.getByLabelText(copy("inbox.firstMessageLabel"));
  const start = async () => { const box = first(); await act(async () => { fireEvent.submit(box.closest("form")); }); await waitFor(() => expect(box).toBeEnabled()); };

  it.each([["the general form", null], ["the form to one Steward", { view: "messages", startStewardUserId: "steward-1", stewardName: "Example Steward" }]])(
    "end together on %s when the box is emptied", async (_name, focus) => {
      const server = keyedServer();
      firstForm(server, { focus });
      type(first(), WORDS);
      await start();
      await waitFor(() => expect(line()).toContain(promise));
      type(first(), "");
      type(first(), WORDS);
      expect(line()).not.toContain(promise);
      await start();
      await waitFor(() => expect(server.calls).toHaveLength(2));
      expect(server.calls[1].key).not.toBe(server.calls[0].key);
    });

  it("stay with a first message whose form was left while it was being sent", async () => {
    const server = keyedServer();
    const focus = { view: "messages", startStewardUserId: "steward-1", stewardName: "Example Steward" };
    let fail;
    const page = (nonce) => <LanguageProvider lang={lang}><MessagesView key={nonce} desktop focus={focus} onReadConversation={vi.fn(async () => null)} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()}
      data={{ member: { id: "member-1" }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] } }}
      onStartStewardConversation={() => new Promise((_resolve, reject) => { fail = reject; })} /></LanguageProvider>;
    const view = render(page(1));
    type(first(), WORDS);
    fireEvent.submit(first().closest("form"));
    view.rerender(page(2));
    await act(async () => { fail(new TypeError("Failed to fetch")); });
    await waitFor(() => expect(line()).toContain(promise));
    expect(server.calls).toHaveLength(0);
  });

  it("belong to one union: the same words in another union's form are a new message", async () => {
    const server = keyedServer();
    const view = firstForm(server);
    type(first(), WORDS);
    await start();
    firstForm(server, { organizationId: "union-b", view });
    expect(first()).toHaveValue("");
    type(first(), WORDS);
    await start();
    expect(server.calls[1].key).not.toBe(server.calls[0].key);
    expect(server.stored).toHaveLength(2);
  });

  // ---- scheduled sends
  const schedule = async (page) => {
    type(page.time, "2099-11-10T09:00");
    type(page.box, WORDS);
    await submit(page);
    await waitFor(() => expect(line()).toContain(promise));
  };
  it.each(pages.flatMap(([name, open]) => [["sent", "inbox.scheduleAlreadySent"], ["cancelled", "inbox.scheduleAlreadyCancelled"], ["failed", "inbox.scheduleAlreadyFailed"]].map(([status, key]) => [status, name, open, key])))(
    "a repeated scheduled send that was %s meanwhile says so on %s, keeps the words and can be scheduled again", async (status, _name, open, key) => {
      const page = await open();
      await schedule(page);
      page.server.stored[0].status = status;
      await submit(page);
      await waitFor(() => expect(line()).toBe(copy(key)));
      expect(page.notices).not.toContain(copy("inbox.scheduled"));
      expect(page.box).toHaveValue(WORDS);
      expect(page.time).toHaveValue("2099-11-10T09:00");
      await submit(page);
      await waitFor(() => expect(page.notices).toContain(copy("inbox.scheduled")));
      expect(page.server.scheduled()).toHaveLength(1);
      expect(page.server.calls[2].key).not.toBe(page.server.calls[0].key);
      await waitFor(() => expect(page.box).toHaveValue(""));
      expect(line()).toBe("");
    });

  it.each(pages)("cancelling the scheduled message on %s ends its key and the promise", async (_name, open) => {
    const page = await open();
    await schedule(page);
    const row = await waitFor(() => page.root.querySelector(".inbox-scheduled__row button") ?? Promise.reject(new Error("no row yet")));
    await act(async () => { fireEvent.click(row); });
    expect(page.box).toHaveValue(WORDS);
    expect(line()).not.toContain(promise);
    await submit(page);
    await waitFor(() => expect(page.notices).toContain(copy("inbox.scheduled")));
    expect(page.server.calls).toHaveLength(2);
    expect(page.server.scheduled()).toHaveLength(1);
  });

  it("removing the message that had arrived ends its key: sent again, the words are a new message", async () => {
    const server = keyedServer();
    const messagingApi = {
      redactMessage: vi.fn(async (id) => ({ redacted: true, message: { id, body: "", redacted_at: at } })),
      toggleReaction: vi.fn(), toggleSaved: vi.fn(), remind: vi.fn(),
    };
    const page = (messages) => <LanguageProvider lang={lang}><MessagesView desktop messagingApi={messagingApi} onNotice={vi.fn()} onReadConversation={vi.fn(async () => null)} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()}
      onSendMessage={(id, body, _inline, _item, key) => memberApi.sendMemberMessage(server.client, id, body, key)}
      data={{ member: { id: "member-1" }, conversations: [{ ...conversation, messages }], broadcasts: [], product: { spaces: [], documents: [] } }} /></LanguageProvider>;
    window.history.replaceState({}, "", "/m/messages?conversation=conversation-1");
    const view = render(page([]));
    const box = await screen.findByPlaceholderText(copy("inbox.composerPlaceholder"));
    const send = () => act(async () => { fireEvent.submit(box.form); });
    type(box, WORDS);
    await send();
    view.rerender(page([{ id: "saved-1", conversation_id: "conversation-1", user_id: "member-1", sender_kind: "member", sender_name: "Example", body: WORDS, created_at: at }]));
    await waitFor(() => expect(line()).toContain(promise));
    const row = () => within(document.querySelector(".inbox-msg"));
    fireEvent.click(await row().findByText(lang === "es" ? "Eliminar" : "Remove"));
    await act(async () => { fireEvent.click(row().getByText(lang === "es" ? "Confirmar eliminación" : "Confirm removal")); });
    expect(messagingApi.redactMessage).toHaveBeenCalledWith("saved-1");
    expect(line()).not.toContain(promise);
    await send();
    await waitFor(() => expect(server.stored).toHaveLength(2));
  });

  // ---- a document without words
  it("a reply that was sent also ends the key of a document shared without words", async () => {
    const page = await desk();
    type(page.select, "document-1");
    await submit(page);
    await waitFor(() => expect(line()).toContain(promise));
    type(page.select, "");
    type(page.box, WORDS);
    await submit(page);
    await waitFor(() => expect(page.box).toHaveValue(""));
    type(page.select, "document-1");
    await submit(page);
    await waitFor(() => expect(page.server.calls).toHaveLength(3));
    expect(page.server.stored).toHaveLength(3);
  });
});

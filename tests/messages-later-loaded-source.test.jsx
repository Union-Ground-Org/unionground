import { createClient } from "@supabase/supabase-js";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadTaskConversationLanding } from "../src/features/connectedWorkflows/landing.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { listMemberLater } from "../src/lib/memberApi.js";
import { MessagesView } from "../src/views/MessagesView.jsx";

// #13582: a save whose conversation or task the inbox has already loaded
// opens from the loaded rows, with no exact read, and a closed one opens
// again from the current rows; a loaded task without the saved message reads
// it, and a reply sent from the opened message joins its conversation
// (tests/messages-later-selection.test.jsx covers sources not loaded).
const uuid = n => "20000000-0000-4000-8000-" + String(n).padStart(12, "0");
const member = uuid(1);
const steward = uuid(2);
const at = "2026-11-01T00:00:00Z";
const save = (id, sourceKind, place, firstLine) => ({
  id: uuid(id), sourceKind, targetId: uuid(id + 1), messageId: uuid(id + 2),
  author: "Sam", place, firstLine, firstLineEs: null, sentAt: at, savedAt: at, status: "in_progress",
});
const direct = save(10, "private", "Steward conversation", "Saved direct preview");
const task = save(20, "task", "Meeting notes", "Saved task preview");
const directBody = "Loaded private reply";
const taskBody = "Loaded task reply";
const page = (...items) => ({ items, next: null, counts: { inProgress: items.length, archived: 0, completed: 0 } });

beforeEach(() => {
  window.history.replaceState({}, "", "/m/messages");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network request"); }));
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(() => {
  window.history.replaceState({}, "", "/m");
  vi.unstubAllGlobals();
});

function reader(lang, { taskMessagesLoaded = true } = {}) {
  // The normal query builder, RPC wrapper and task loader, over a local
  // transport that answers the Later list and the saved task message.
  const list = vi.fn().mockResolvedValue(page(direct, task));
  const fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin !== "https://later-loaded.invalid") throw new Error("Unexpected origin");
    if (url.pathname.endsWith("/list_member_later")) {
      return new Response(JSON.stringify(await list(JSON.parse(init.body))), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    }
    const eq = key => url.searchParams.get(key);
    const table = url.pathname.split("/").at(-1);
    let rows = [];
    if (table === "get_connected_workflow_context") rows = { available: true };
    if (table === "chapter_task_messages" && eq("id") === "eq." + task.messageId && eq("task_id") === "eq." + task.targetId) {
      rows = [{ id: task.messageId, task_id: task.targetId, body: taskBody, sender_id: steward, recipient_id: member, created_at: at }];
    }
    if (table === "chapter_tasks" && eq("id") === "eq." + task.targetId) rows = [{ id: task.targetId, title: task.place, status: "in_progress" }];
    return new Response(JSON.stringify(rows), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const client = createClient("https://later-loaded.invalid", "fictional-test-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "later-loaded-" + lang },
    global: { fetch },
  });
  const loadSourceLanding = vi.fn();
  const loadTaskLanding = vi.fn(ref => loadTaskConversationLanding(client, ref, { userId: member }));
  const messageAction = vi.fn(async (kind, id, action, value) => (action === "state"
    ? { saved: id === direct.messageId, reminders: [], reactions: [], canEdit: false }
    : { id: uuid(90), body: value, sender_kind: "member", sender_name: "Member", created_at: "2026-11-02T00:00:00Z" }));
  const data = {
    member: { id: member, organizationId: "org", chapterId: "chapter" },
    conversations: [{
      id: direct.targetId, counterpartRole: "steward", sender: direct.author, initials: "SA", preview: directBody,
      dateLabel: "Nov 1", unread: 0,
      messages: [{ id: direct.messageId, sender_kind: "steward", sender_name: direct.author, body: directBody, created_at: at }],
    }],
    broadcasts: [], product: { spaces: [], documents: [] },
    tasks: [{ id: task.targetId, title: task.place }],
    taskMessages: !taskMessagesLoaded ? [] : [{ id: task.messageId, taskId: task.targetId, recipientId: member, senderId: steward, body: taskBody, createdAt: at }],
  };
  const view = () => (
    <LanguageProvider lang={lang}>
      <MessagesView desktop alt={lang === "es"} messagingApi={{
        pollScope: JSON.stringify([member, 1, "org", "chapter"]),
        listLater: (...args) => listMemberLater(client, ...args), loadSourceLanding, loadTaskLanding, messageAction,
        toggleReaction: vi.fn(), toggleSaved: vi.fn(), remind: vi.fn(),
      }} data={data} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} />
    </LanguageProvider>
  );
  return { list, loadSourceLanding, loadTaskLanding, messageAction, view };
}

describe.each(["en", "es"])("Later with a loaded source (%s)", lang => {
  const text = catalogue[lang];
  async function start(options) {
    const source = reader(lang, options);
    const { rerender } = render(source.view());
    fireEvent.click(screen.getByRole("button", { name: text["inbox.filter.saved"] }));
    await screen.findByText(direct.firstLine);
    return { ...source, refresh: () => rerender(source.view()) };
  }

  it("opens a saved private message in its loaded conversation without an exact read", async () => {
    const { loadSourceLanding, refresh } = await start();
    await act(async () => { fireEvent.click(screen.getByText(direct.firstLine)); });
    expect(await screen.findByText(directBody, { selector: "article p" })).toBeInTheDocument();
    expect(loadSourceLanding).not.toHaveBeenCalled();
    refresh();
    await screen.findByText(direct.firstLine);
    expect(screen.getByText(directBody, { selector: "article p" })).toBeInTheDocument();
    expect(loadSourceLanding).not.toHaveBeenCalled();
  });

  it("opens a saved task from its loaded messages, and again after a close", async () => {
    const { loadTaskLanding, refresh } = await start();
    fireEvent.click(screen.getByText(task.firstLine));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(taskBody)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: text["dialogs.close"] }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    refresh();
    const restored = await screen.findByText(task.firstLine);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(restored);
    expect(within(await screen.findByRole("dialog")).getByText(taskBody)).toBeInTheDocument();
    expect(loadTaskLanding).not.toHaveBeenCalled();
  });

  it("reads a saved task's message when the inbox holds the task but not its messages", async () => {
    const { loadTaskLanding } = await start({ taskMessagesLoaded: false });
    fireEvent.click(screen.getByText(task.firstLine));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(taskBody)).toBeInTheDocument();
    expect(loadTaskLanding).toHaveBeenCalledOnce();
    expect(loadTaskLanding).toHaveBeenCalledWith(expect.objectContaining({ taskId: task.targetId, messageId: task.messageId }));
  });

  it("adds a reply sent from a message opened from Later to its conversation", async () => {
    const { messageAction } = await start();
    await act(async () => { fireEvent.click(screen.getByText(direct.firstLine)); });
    const saved = (await screen.findByText(directBody, { selector: "article p" })).closest("article");
    fireEvent.click(await within(saved).findByRole("button", { name: text["inbox.reply"] }));
    fireEvent.change(within(saved).getByRole("textbox", { name: text["inbox.replyToMessage"] }), { target: { value: "Thanks, noted" } });
    await act(async () => { fireEvent.click(within(saved).getByRole("button", { name: text["inbox.sendReply"] })); });
    // #16468: a reply goes with its key, also from Later.
    expect(messageAction).toHaveBeenCalledWith("private", direct.messageId, "reply", "Thanks, noted", expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f-]{27}$/));
    expect(await screen.findByText("Thanks, noted", { selector: "article p" })).toBeInTheDocument();
    expect(screen.getByText(directBody, { selector: "article p" })).toBeInTheDocument();
  });
});

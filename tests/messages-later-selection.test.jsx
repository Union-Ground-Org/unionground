import { createClient } from "@supabase/supabase-js";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPrivateMessageLanding, loadTaskConversationLanding } from "../src/features/connectedWorkflows/landing.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { listMemberLater } from "../src/lib/memberApi.js";
import { MessagesView } from "../src/views/MessagesView.jsx";

// #14116 / #13582: the list and the independently hydrated source must
// agree after a refresh. A hidden save is omitted, not an error row.
const uuid = n => "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
const member = uuid(1);
const at = "2026-11-01T00:00:00Z";
const save = (id, sourceKind, place, firstLine) => ({
  id: uuid(id), sourceKind, targetId: uuid(id + 1), messageId: uuid(id + 2),
  author: "Sam", place, firstLine, firstLineEs: null, sentAt: at, savedAt: at, status: "in_progress",
});
const direct = save(10, "private", "Steward conversation", "Saved direct preview");
const task = save(20, "task", "Meeting notes", "Saved task preview");
const page = (...items) => ({ items, next: null, counts: { inProgress: items.length, archived: 0, completed: 0 } });
const active = page(direct, task);
const hidden = page();
const oldBody = "Earlier private reply";
const freshBody = "Updated private reply";
const taskBody = "Earlier task reply";
let sequence = 0;

beforeEach(() => {
  window.history.replaceState({}, "", "/m/messages");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network request"); }));
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  window.history.replaceState({}, "", "/m");
  vi.unstubAllGlobals();
});

function reader(lang) {
  // Use the normal query builder, RPC wrapper and exact-source loaders.
  // Only the transport is local. Neither source is in the initial inbox.
  const list = vi.fn().mockResolvedValue(active);
  const readDirect = vi.fn().mockResolvedValue(oldBody);
  const readTask = vi.fn().mockResolvedValue(taskBody);
  const reply = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json" },
  });
  const fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin !== "https://later.invalid") throw new Error("Unexpected origin");
    const table = url.pathname.split("/").at(-1);
    const eq = key => url.searchParams.get(key);
    if (table === "list_member_later") {
      const result = await list(JSON.parse(init.body));
      return result === "denied" ? reply({ code: "42501", message: "Not authorized" }, 403) : reply(result);
    }
    if (table === "get_connected_workflow_context") return reply({ available: true });
    if (table === "member_messages" && eq("id") === "eq." + direct.messageId
      && eq("user_id") === "eq." + member && eq("conversation_id") === "eq." + direct.targetId) {
      return reply([{ id: direct.messageId, user_id: member, conversation_id: direct.targetId, body: await readDirect(),
        sender_name: direct.author, sender_kind: "steward", created_at: at }]);
    }
    if (table === "member_conversations" && eq("id") === "eq." + direct.targetId && eq("user_id") === "eq." + member) {
      return reply([{ id: direct.targetId, user_id: member, title: direct.place }]);
    }
    if (table === "chapter_task_messages" && eq("id") === "eq." + task.messageId && eq("task_id") === "eq." + task.targetId) {
      return reply([{ id: task.messageId, task_id: task.targetId, body: await readTask(),
        sender_id: uuid(2), recipient_id: member, created_at: at }]);
    }
    if (table === "chapter_tasks" && eq("id") === "eq." + task.targetId) {
      return reply([{ id: task.targetId, title: task.place, status: "in_progress" }]);
    }
    return reply([]);
  };
  const client = createClient("https://later.invalid", "fictional-test-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "later-" + ++sequence },
    global: { fetch },
  });
  const loadSourceLanding = vi.fn(ref => loadPrivateMessageLanding(client, ref, { userId: member, lang }));
  const loadTaskLanding = vi.fn(ref => loadTaskConversationLanding(client, ref, { userId: member }));
  const view = ({ generation = 1, chapter = "chapter", staff = false, seeded = false, narrow = false } = {}) => (
    <LanguageProvider lang={lang}>
      <MessagesView desktop={!narrow} alt={lang === "es"} staffAccess={staff} messagingApi={{
        pollScope: JSON.stringify([member, generation, "org", chapter]),
        listLater: (...args) => listMemberLater(client, ...args), loadSourceLanding, loadTaskLanding,
      }} data={{
        member: { id: member, organizationId: "org", chapterId: chapter },
        conversations: [], broadcasts: [], product: { spaces: [], documents: [] },
        tasks: seeded ? [{ id: task.targetId, title: task.place }] : [],
        taskMessages: seeded ? [{ id: task.messageId, taskId: task.targetId, recipientId: member,
          senderId: uuid(2), body: taskBody, createdAt: at }] : [],
      }} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} />
    </LanguageProvider>
  );
  return { list, readDirect, readTask, loadSourceLanding, loadTaskLanding, view };
}

describe.each(["en", "es"])("Later selection (%s)", lang => {
  const text = catalogue[lang];
  const click = name => fireEvent.click(screen.getByRole("button", { name }));
  const composer = () => screen.queryByRole("textbox", { name: text["inbox.taskComposer"] });
  const retry = () => click(text["inbox.later.retry"]);
  const unavailable = () => screen.findByText(text["inbox.later.loadFailed"]);
  const empty = text["inbox.later.empty.in_progress"];
  async function start(options) {
    const source = reader(lang);
    const { rerender } = render(source.view(options));
    click(text["inbox.filter.saved"]);
    await screen.findByText(direct.firstLine);
    expect(source.list).toHaveBeenCalledWith(expect.objectContaining({ p_limit: 50, p_status: "in_progress" }));
    return { ...source, refresh: next => rerender(source.view(next)) };
  }

  it.each(["missing", "reader", "offline"])("retires delayed exact conversation on %s and needs a fresh click", async reason => {
    const { list, readDirect, loadSourceLanding, refresh } = await start();
    const late = Promise.withResolvers();
    readDirect.mockReturnValueOnce(late.promise).mockResolvedValue(freshBody);
    fireEvent.click(screen.getByText(direct.firstLine));
    await waitFor(() => expect(readDirect).toHaveBeenCalledOnce());
    const next = { generation: reason === "reader" ? 2 : 1 };
    if (reason === "missing") list.mockResolvedValueOnce(page(task));
    if (reason === "offline") list.mockRejectedValueOnce(new Error("offline"));
    refresh(next);
    if (reason === "offline") {
      await unavailable();
      expect(screen.queryByText(empty)).toBeNull();
    } else await screen.findByText(task.firstLine);
    if (reason === "missing") expect(screen.queryByText(direct.firstLine)).toBeNull();
    await act(async () => {
      late.resolve(oldBody);
      const result = await loadSourceLanding.mock.results[0].value;
      expect(result.message.body).toBe(oldBody);
    });
    expect(screen.queryByText(oldBody)).toBeNull();
    if (reason === "offline") retry();
    else refresh(next);
    const restored = await screen.findByText(direct.firstLine);
    expect(loadSourceLanding).toHaveBeenCalledOnce();
    expect(screen.queryByText(oldBody)).toBeNull();
    expect(screen.queryByText(freshBody)).toBeNull();
    fireEvent.click(restored);
    expect(await screen.findByText(freshBody)).toBeInTheDocument();
    expect(loadSourceLanding).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(oldBody)).toBeNull();
  });

  it("retires an already visible private detail when the saved list becomes empty", async () => {
    const { list, refresh, loadSourceLanding } = await start();
    fireEvent.click(screen.getByText(direct.firstLine));
    await screen.findByText(oldBody);
    list.mockResolvedValueOnce(hidden);
    refresh();
    await screen.findByText(empty);
    expect(screen.queryByText(oldBody)).toBeNull();
    refresh();
    await screen.findByText(direct.firstLine);
    expect(screen.queryByText(oldBody)).toBeNull();
    expect(loadSourceLanding).toHaveBeenCalledOnce();
  });

  it("drops a pending task answer after a successful zero, including on a later seeded load", async () => {
    const { readTask, loadTaskLanding, list, refresh } = await start();
    const late = Promise.withResolvers();
    readTask.mockReturnValueOnce(late.promise);
    fireEvent.click(screen.getByText(task.firstLine));
    await waitFor(() => expect(readTask).toHaveBeenCalledOnce());
    list.mockResolvedValueOnce(hidden);
    refresh();
    await screen.findByText(empty);
    await act(async () => { late.resolve(taskBody); await loadTaskLanding.mock.results[0].value; });
    expect(screen.queryByRole("dialog")).toBeNull();
    refresh({ seeded: true });
    await screen.findByText(task.firstLine);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not issue an exact request for a seeded task after switching chapters", async () => {
    const { list, refresh, loadTaskLanding } = await start({ seeded: true });
    fireEvent.click(screen.getByText(task.firstLine));
    await screen.findByText(taskBody);
    list.mockResolvedValueOnce(hidden);
    refresh({ chapter: "other" });
    await screen.findByText(empty);
    expect(loadTaskLanding).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["temporary", "hidden", "denied", "role"])("separates an unavailable task from a lost save: %s", async reason => {
    const { list, readTask, refresh } = await start();
    fireEvent.click(screen.getByText(task.firstLine));
    await screen.findByText(taskBody);
    fireEvent.change(composer(), { target: { value: "Unsent reply" } });
    refresh();
    await screen.findByText(task.firstLine);
    expect(composer()).toHaveValue("Unsent reply");
    const next = { staff: reason === "role" };
    if (reason === "denied") list.mockResolvedValueOnce("denied");
    else list.mockRejectedValueOnce(new Error("offline"));
    refresh(next);
    await unavailable();
    expect(screen.queryByText(taskBody)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    if (reason === "hidden") list.mockResolvedValueOnce(hidden);
    retry();
    if (reason === "hidden") {
      await screen.findByText(empty);
      refresh(next);
    }
    const restored = await screen.findByText(task.firstLine);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(readTask).toHaveBeenCalledOnce();
    readTask.mockResolvedValue("New task detail");
    fireEvent.click(restored);
    await screen.findByText("New task detail");
    expect(composer()).toHaveValue(reason === "temporary" ? "Unsent reply" : "");
  });

  it("keeps a manually closed task closed through an offline retry", async () => {
    const { list, readTask, refresh } = await start();
    fireEvent.click(screen.getByText(task.firstLine));
    await screen.findByText(taskBody);
    fireEvent.change(composer(), { target: { value: "Discard on close" } });
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: text["dialogs.close"] }));
    // The typed reply is asked about first (#15727).
    fireEvent.click(await dialog.findByRole("button", { name: text["casework.workspace.discardAndClose"] }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    list.mockRejectedValueOnce(new Error("offline"));
    refresh();
    await unavailable();
    retry();
    const restored = await screen.findByText(task.firstLine);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(readTask).toHaveBeenCalledOnce();
    readTask.mockResolvedValue("Reopened task detail");
    await act(async () => { fireEvent.click(restored); });
    expect(readTask).toHaveBeenCalledTimes(2);
    await screen.findByText("Reopened task detail");
    expect(composer()).toHaveValue("");
  });

  it.each(["task", "private"])("reads a manually closed %s again after a successful refresh", async kind => {
    const { readTask, readDirect, refresh } = await start({ narrow: true });
    const isTask = kind === "task";
    const row = isTask ? task : direct;
    const read = isTask ? readTask : readDirect;
    const old = isTask ? taskBody : oldBody;
    fireEvent.click(screen.getByText(row.firstLine));
    await screen.findByText(old);
    if (isTask) fireEvent.change(composer(), { target: { value: "Discard on close" } });
    if (!isTask && lang === "es") click(text["altShell.msgBack"]);
    else fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: text["dialogs.close"] }));
    // The typed task message is asked about first (#15727).
    if (isTask) fireEvent.click(await screen.findByRole("button", { name: text["casework.workspace.discardAndClose"] }));
    await waitFor(() => expect(screen.queryByText(old)).toBeNull());
    refresh({ narrow: true });
    const restored = await screen.findByText(row.firstLine);
    expect(screen.queryByText(old)).toBeNull();
    expect(read).toHaveBeenCalledOnce();
    const next = Promise.withResolvers();
    read.mockReturnValueOnce(next.promise);
    await act(async () => { fireEvent.click(restored); });
    expect.soft(screen.queryByText(old)).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    await act(async () => { next.resolve("Reopened detail"); });
    expect(await screen.findByText("Reopened detail")).toBeInTheDocument();
    if (isTask) expect(composer()).toHaveValue("");
  });


  it("does not let Later take over a task opened by an ordinary task link", async () => {
    window.history.replaceState({}, "", "/m/messages?taskThread=" + task.targetId + "&message=" + task.messageId);
    const { view, list, readTask } = reader(lang);
    const { rerender } = render(view());
    await screen.findByText(taskBody);
    fireEvent.change(composer(), { target: { value: "Keep this reply" } });
    rerender(view());
    expect(composer()).toHaveValue("Keep this reply");
    expect(readTask).toHaveBeenCalledOnce();
    expect(list).not.toHaveBeenCalled();
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: text["dialogs.close"] }));
    // The typed reply is asked about first (#15727).
    fireEvent.click(await dialog.findByRole("button", { name: text["casework.workspace.discardAndClose"] }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(view());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

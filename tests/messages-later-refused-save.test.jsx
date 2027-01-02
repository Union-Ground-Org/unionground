import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { MessagesView } from "../src/views/MessagesView.jsx";

// #15650: with Later chosen, a saved message that cannot be opened says why,
// and a save pressed under Details never closes the conversation it is in.
const old = { id: "m-old", sender_kind: "member", sender_name: "Member", body: "First note", created_at: "2026-07-12T01:00:00.000Z" };
const recent = { ...old, id: "m-new", body: "Second note", created_at: "2026-07-12T05:00:00.000Z" };
const row = (id, messageId, firstLine) => ({
  id, messageId, firstLine, firstLineEs: null, sourceKind: "private", targetId: "conv-1", status: "in_progress",
  author: "Dana", place: "Steward conversation", sentAt: old.created_at, savedAt: old.created_at,
});
const oldRow = row("saved-old", "m-old", "Row for the first note");
const recentRow = row("saved-new", "m-new", "Row for the second note");
const taskRow = { ...row("saved-task", "m-task", "Row for a task note"), sourceKind: "task", targetId: "task-1" };
const refusal = { code: "42501", message: "Not authorized" };

let scrolled;
beforeEach(() => {
  scrolled = vi.fn();
  Element.prototype.scrollIntoView = scrolled;
  window.history.replaceState({}, "", "/m/messages");
});
afterEach(() => {
  delete Element.prototype.scrollIntoView;
  delete HTMLElement.prototype.clientWidth;
  window.history.replaceState({}, "", "/m");
});

// The panes measure their own width: 1300 keeps the list beside the open
// conversation, 0 (jsdom's own answer) is the one-column layout.
const layouts = [
  ["columns", { desktop: true }, 1300], ["one column", { desktop: true }, 0],
  ["alternate shell, one column", { desktop: true, alt: true }, 0], ["phone", { desktop: false }, 0],
];

describe.each(["en", "es"])("Later and a saved message (%s)", (lang) => {
  const text = catalogue[lang];
  const unavailable = () => screen.queryAllByText(text["linkedMessage.unavailable"]);
  const failed = () => screen.queryAllByText(text["linkedMessage.failed"]);
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  const open = (body = "Second note") => screen.queryByText(body, { selector: "article p" });

  async function later({ rows = [oldRow], messages = [recent], layout = layouts[0], api = {}, tasks = [], pageSize = 50 } = {}) {
    const [, shell, width] = layout;
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
    const shown = { rows };
    const listLater = vi.fn(async (part, before) => {
      const start = before ? before.start : 0;
      const items = part === "in_progress" ? shown.rows.slice(start, start + pageSize) : [];
      const more = part === "in_progress" && start + pageSize < shown.rows.length;
      return { items, next: more ? { id: items.at(-1).id, savedAt: items.at(-1).savedAt, start: start + pageSize } : null, counts: { inProgress: shown.rows.length, archived: 0, completed: 1 } };
    });
    const view = () => (
      <LanguageProvider lang={lang}>
        <MessagesView {...shell} messagingApi={{ pollScope: "reader", listLater, ...api }} data={{
          member: { id: "member-1" }, broadcasts: [], tasks, taskMessages: [], product: { spaces: [], documents: [] },
          savedMessages: [
            { id: "saved-old", sourceKind: "private", available: true, preview: "Kept: first", targetId: "conv-1", messageId: "m-old" },
            { id: "saved-new", sourceKind: "private", available: true, preview: "Kept: second", targetId: "conv-1", messageId: "m-new" },
          ],
          conversations: [{ id: "conv-1", counterpartRole: "steward", sender: "Chapter steward", initials: "CS", preview: "x", dateLabel: "Jul 12", unread: 0, messages }],
        }} onSendMessage={vi.fn()} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()} onNotice={vi.fn()} />
      </LanguageProvider>
    );
    const { rerender } = render(view());
    fireEvent.click(screen.getByRole("button", { name: text["inbox.filter.saved"] }));
    if (rows.length) await screen.findByText(rows[0].firstLine);
    else await screen.findByText(text["inbox.later.empty.in_progress"]);
    return { listLater, refresh: async (next, times = 1) => { shown.rows = next; for (let n = 0; n < times; n++) rerender(view()); await settle(); } };
  }

  it.each(layouts)("names a refused save once, and keeps saying so after Later reads again: %s", async (...layout) => {
    const loadSourceLanding = vi.fn().mockRejectedValue(refusal);
    const { refresh } = await later({ layout, api: { loadSourceLanding } });
    fireEvent.click(screen.getByText(oldRow.firstLine));
    await waitFor(() => expect(unavailable()).toHaveLength(1));
    const notice = unavailable()[0].closest("section");
    expect(notice).toHaveAttribute("role", "alert");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    // A retry cannot help a refusal; Dismiss can.
    expect(within(notice).queryByRole("button", { name: text["linkedMessage.retry"] })).toBeNull();
    // Later pages by 50, so the notice is brought to the reader.
    await waitFor(() => expect(scrolled.mock.contexts).toContain(notice));
    // The next read leaves the refused save out. The words stay.
    await refresh([]);
    expect(screen.getByText(text["inbox.later.empty.in_progress"])).toBeInTheDocument();
    expect(unavailable()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: text["linkedMessage.dismiss"] }));
    expect(unavailable()).toHaveLength(0);
  });

  it.each(layouts)("offers Try again where the reader can see it when the read fails: %s", async (...layout) => {
    const loadSourceLanding = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ conversation: null, message: old });
    await later({ layout, api: { loadSourceLanding } });
    fireEvent.click(screen.getByText(oldRow.firstLine));
    await waitFor(() => expect(failed()).toHaveLength(1));
    // The conversation stays open, and where it covers the list it carries the words.
    const thread = open().closest(".app-dialog, .inbox-detail, .ug-msg-thread");
    expect(thread.contains(failed()[0])).toBe(layout[2] === 0);
    fireEvent.click(screen.getByRole("button", { name: text["linkedMessage.retry"] }));
    await waitFor(() => expect(open("First note")).toBeInTheDocument());
    expect(failed()).toHaveLength(0);
    expect(loadSourceLanding).toHaveBeenCalledTimes(2);
  });

  it("names a refused task save", async () => {
    await later({ rows: [taskRow], api: { loadTaskLanding: vi.fn().mockRejectedValue(refusal) } });
    fireEvent.click(screen.getByText(taskRow.firstLine));
    expect(await screen.findByText(text["linkedSource.unavailable"])).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(layouts)("offers Try again inside a task that opened without its saved message: %s", async (...layout) => {
    const answer = { task: { id: "task-1", title: "Post the flyers" }, messages: [{ id: "m-task", taskId: "task-1", senderId: "steward-1", recipientId: "member-1", body: "Saved task note", createdAt: old.created_at }] };
    const loadTaskLanding = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(answer);
    await later({ rows: [taskRow], layout, tasks: [answer.task], api: { loadTaskLanding } });
    fireEvent.click(screen.getByText(taskRow.firstLine));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(text["linkedSource.failed"])).toBeInTheDocument();
    expect(screen.getAllByText(text["linkedSource.failed"])).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole("button", { name: text["linkedMessage.retry"] }));
    expect(await within(dialog).findByText("Saved task note")).toBeInTheDocument();
    expect(screen.queryByText(text["linkedSource.failed"])).toBeNull();
  });

  it("keeps the conversation of a row past the first page open when Later reads again", async () => {
    const { refresh } = await later({ rows: [recentRow, oldRow], messages: [old, recent], pageSize: 1 });
    fireEvent.click(screen.getByRole("button", { name: text["inbox.later.more"] }));
    fireEvent.click(await screen.findByText(oldRow.firstLine));
    await settle();
    // Two refreshes at once: the first is cut off before its second page.
    await refresh([recentRow, oldRow], 2);
    expect(screen.getByText(oldRow.firstLine)).toBeInTheDocument();
    expect(open("First note")).toBeInTheDocument();
    await refresh([recentRow]);
    expect(open("First note")).toBeNull();
  });

  it("keeps the conversation open while the reader looks through Later's other parts", async () => {
    const { refresh } = await later({ rows: [recentRow, oldRow], messages: [old, recent], pageSize: 1 });
    fireEvent.click(screen.getByRole("button", { name: text["inbox.later.more"] }));
    fireEvent.click(await screen.findByText(oldRow.firstLine));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: text["inbox.later.part.completed"] }));
    await screen.findByText(text["inbox.later.empty.completed"]);
    expect(open("First note")).toBeInTheDocument();
    await refresh([recentRow, oldRow]);
    expect(open("First note")).toBeInTheDocument();
    // Back in its own part the row is looked for again, as far as it was read.
    const back = () => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${text["inbox.later.part.in_progress"]}`) }));
    back();
    await screen.findByText(oldRow.firstLine);
    expect(open("First note")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: text["inbox.later.part.completed"] }));
    await screen.findByText(text["inbox.later.empty.completed"]);
    await refresh([recentRow]);
    back();
    await settle();
    expect(open("First note")).toBeNull();
  });

  it("keeps the conversation of a later row open when a refresh cannot read that row's page", async () => {
    const { refresh, listLater } = await later({ rows: [recentRow, oldRow], messages: [old, recent], pageSize: 1 });
    fireEvent.click(screen.getByRole("button", { name: text["inbox.later.more"] }));
    fireEvent.click(await screen.findByText(oldRow.firstLine));
    await settle();
    const read = listLater.getMockImplementation();
    listLater.mockImplementationOnce(read).mockRejectedValueOnce(new Error("offline"));
    await refresh([recentRow, oldRow]);
    expect(screen.getByRole("button", { name: text["inbox.later.moreFailed"] })).toBeInTheDocument();
    expect(screen.queryByText(oldRow.firstLine)).toBeNull();
    expect(open("First note")).toBeInTheDocument();
    expect(unavailable()).toHaveLength(0);
    // The next good read settles it: the row's page answers without the row.
    await refresh([recentRow]);
    expect(open("First note")).toBeNull();
  });

  it("answers a press when Later drops the save before its message is read, but not when the reader moved it", async () => {
    const loadSourceLanding = vi.fn(() => new Promise(() => {}));
    const setLaterStatus = vi.fn(async (id, status) => ({ id, status }));
    const { refresh } = await later({ api: { loadSourceLanding, setLaterStatus } });
    fireEvent.click(screen.getByText(oldRow.firstLine));
    await refresh([]);
    expect(unavailable()).toHaveLength(1);
    expect(open()).toBeNull();
    await refresh([oldRow]);
    fireEvent.click(screen.getByText(oldRow.firstLine));
    await waitFor(() => expect(unavailable()).toHaveLength(0));
    fireEvent.click(screen.getByRole("button", { name: text["inbox.later.moveTo.completed.label"].replace("{line}", oldRow.firstLine) }));
    await settle();
    expect(setLaterStatus).toHaveBeenCalledOnce();
    expect(screen.queryByText(oldRow.firstLine)).toBeNull();
    expect(unavailable()).toHaveLength(0);
  });

  it("keeps the conversation open when Details names a save in another part of Later", async () => {
    window.history.replaceState({}, "", "/m/messages?conversation=conv-1");
    const { refresh } = await later({ rows: [recentRow], messages: [old, recent] });
    fireEvent.click(screen.getByText(recentRow.firstLine));
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Kept: first" }));
    await settle();
    expect(open("First note").closest("article")).toHaveFocus();
    await refresh([recentRow]);
    expect(open("First note")).toBeInTheDocument();
    // Later opened this conversation from the second note's row. Losing that
    // row still closes it, whichever save was pressed under Details since.
    await refresh([]);
    expect(open("First note")).toBeNull();
  });
});

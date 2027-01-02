// REQ-UG-DELETE-ARCHIVES-INSTEAD-20261130 (#11120): cancelling a
// scheduled send keeps its row, so the author can put the text back in the
// message box. Putting it back never sends or schedules anything.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n/allLanguages.js";
import { CANCELLED_SCHEDULED_SHOWN, listCancelledScheduledMemberMessages } from "../src/lib/memberApi.js";
import { endMessageDraftSession, messageDraftKey, readMessageDraft } from "../src/lib/messageDrafts.js";
import { deviceParityValue } from "../src/lib/deviceParity.js";

afterEach(() => { cleanup(); endMessageDraftSession(); vi.restoreAllMocks(); });

const cancelled = { id: "sched-9", conversation_id: "conv-1", sender_kind: "member", body: "Bring the overtime log Friday", scheduled_for: "2099-09-18T02:00:00.000Z", status: "cancelled", created_at: "2026-09-01T10:00:00Z" };
const heading = (copy, count) => copy["inbox.cancelledScheduled"].replace("{count}", String(count));

function thread({ scheduled = [], listCancelledScheduled = vi.fn().mockResolvedValue([cancelled]), api = {}, lang = "en" } = {}) {
  const messagingApi = { toggleReaction: vi.fn(), toggleSaved: vi.fn(), remind: vi.fn(), schedule: vi.fn(), listCancelledScheduled, ...api };
  const onSendMessage = vi.fn();
  const onNotice = vi.fn();
  const data = {
    member: { id: "member-1" },
    conversations: [{ id: "conv-1", counterpartRole: "steward", sender: "Chapter steward", preview: "Step 2 answer is due.", dateLabel: "Jul 12", unread: 0, scheduled,
      messages: [{ id: "m1", sender_kind: "member", sender_name: "Member", body: "Step 2 answer is due.", created_at: "2026-07-12T10:00:00Z", read_at: "2026-07-12T10:05:00Z" }] }],
    broadcasts: [],
    product: { spaces: [], documents: [] },
  };
  const onReadConversation = vi.fn().mockResolvedValue(null);
  const tree = (api) => <LanguageProvider lang={lang}><MessagesView data={data} messagingApi={api} onNotice={onNotice} onSendMessage={onSendMessage}
    onReadConversation={onReadConversation} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()} /></LanguageProvider>;
  const view = render(tree(messagingApi));
  fireEvent.click(screen.getByText("Step 2 answer is due.", { selector: ".inbox-row__preview" }));
  // The App rebuilds its API wrappers on every render: same methods, new object.
  const rerenderParent = () => view.rerender(tree({ ...messagingApi }));
  return { dialog: within(screen.getByRole("dialog")), messagingApi, onSendMessage, onNotice, copy: catalogue[lang], rerenderParent };
}

describe("cancelled scheduled messages", () => {
  it.each(["en", "es"])("puts a cancelled send's text back in the message box without sending or scheduling it (%s)", async (lang) => {
    const { dialog, messagingApi, onSendMessage, onNotice, copy } = thread({ lang });
    const archive = (await dialog.findByText(heading(copy, 1))).closest("details");
    expect(messagingApi.listCancelledScheduled).toHaveBeenCalledWith("conv-1");
    expect(within(archive).getByText(/Bring the overtime log Friday/)).toBeInTheDocument();
    fireEvent.click(within(archive).getByRole("button", { name: copy["inbox.cancelledScheduledPutBack"] }));
    await waitFor(() => expect(dialog.getByLabelText(copy["inbox.composerPlaceholder"])).toHaveValue("Bring the overtime log Friday"));
    expect(dialog.getByLabelText(new RegExp(`^${copy["inbox.scheduleFor"]} \\(`))).toHaveValue("");
    expect(onNotice).toHaveBeenCalledWith(copy["inbox.cancelledScheduledRestored"]);
    expect(messagingApi.schedule).not.toHaveBeenCalled();
    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it("lists a send cancelled in this thread from the re-read, not from the cached row", async () => {
    const pending = { ...cancelled, id: "sched-1", body: "Send tonight", status: "pending" };
    const listCancelledScheduled = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([{ ...pending, status: "cancelled" }, cancelled]);
    const cancelScheduled = vi.fn().mockResolvedValue({ cancelled: true });
    const { dialog, copy } = thread({ scheduled: [pending], listCancelledScheduled, api: { cancelScheduled } });
    await waitFor(() => expect(listCancelledScheduled).toHaveBeenCalledTimes(1));
    fireEvent.click(dialog.getByRole("button", { name: copy["inbox.cancelScheduled"] }));
    await waitFor(() => expect(cancelScheduled).toHaveBeenCalledWith("sched-1"));
    const archive = (await dialog.findByText(heading(copy, 2))).closest("details");
    expect(listCancelledScheduled).toHaveBeenCalledTimes(2);
    expect(dialog.queryByRole("region", { name: copy["inbox.scheduledMessages"] })).not.toBeInTheDocument();
    const rows = archive.querySelectorAll(".inbox-cancelled__row");
    expect(rows[0]).toHaveTextContent("Send tonight");
    expect(rows[1]).toHaveTextContent("Bring the overtime log Friday");
  });

  it("offers nothing when the re-read after a cancel finds the text already cleared", async () => {
    const pending = { ...cancelled, id: "sched-1", body: "Send tonight", status: "pending" };
    const listCancelledScheduled = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([{ ...pending, status: "cancelled", body: null }]);
    const cancelScheduled = vi.fn().mockResolvedValue({ cancelled: true });
    const { dialog, copy } = thread({ scheduled: [pending], listCancelledScheduled, api: { cancelScheduled } });
    fireEvent.click(await dialog.findByRole("button", { name: copy["inbox.cancelScheduled"] }));
    await waitFor(() => expect(listCancelledScheduled).toHaveBeenCalledTimes(2));
    expect(dialog.queryByText(/Send tonight/)).not.toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: copy["inbox.cancelledScheduledPutBack"] })).not.toBeInTheDocument();
  });

  it.each(["en", "es"])("says a failed first read is unavailable, not empty, and retries in place (%s)", async (lang) => {
    const listCancelledScheduled = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([cancelled]);
    const { dialog, copy } = thread({ listCancelledScheduled, lang });
    const alert = await dialog.findByRole("alert");
    expect(alert).toHaveTextContent(copy["inbox.cancelledScheduledLoadFailed"]);
    expect(dialog.queryByRole("button", { name: copy["inbox.cancelledScheduledPutBack"] })).not.toBeInTheDocument();
    fireEvent.click(within(alert).getByRole("button", { name: copy["inbox.scheduledRetry"] }));
    expect(await dialog.findByText(heading(copy, 1))).toBeInTheDocument();
    expect(dialog.queryByText(copy["inbox.cancelledScheduledLoadFailed"])).not.toBeInTheDocument();
  });

  it("says a failed refresh happened, beside the rows it could not refresh", async () => {
    const pending = { ...cancelled, id: "sched-1", body: "Send tonight", status: "pending" };
    const listCancelledScheduled = vi.fn().mockResolvedValueOnce([cancelled]).mockRejectedValue(new Error("offline"));
    const cancelScheduled = vi.fn().mockResolvedValue({ cancelled: true });
    const { dialog, copy } = thread({ scheduled: [pending], listCancelledScheduled, api: { cancelScheduled } });
    await dialog.findByText(heading(copy, 1));
    fireEvent.click(dialog.getByRole("button", { name: copy["inbox.cancelScheduled"] }));
    expect(await dialog.findByText(copy["inbox.cancelledScheduledLoadFailed"])).toHaveAttribute("role", "alert");
    expect(dialog.getByText(heading(copy, 1))).toBeInTheDocument();
    expect(dialog.queryByText(/Send tonight/)).not.toBeInTheDocument();
    // #12254: text the failed refresh could not confirm is withheld.
    expect(dialog.queryByText(/Bring the overtime log Friday/)).not.toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: copy["inbox.cancelledScheduledPutBack"] })).not.toBeInTheDocument();
  });

  // #12254: an unrelated parent render does not read again.
  // #12282: Put back copies only what a fresh read still returns.
  it("re-reads before putting back, and refuses a row the server no longer returns", async () => {
    const listCancelledScheduled = vi.fn().mockResolvedValueOnce([cancelled]).mockResolvedValue([]);
    const { dialog, onNotice, copy } = thread({ listCancelledScheduled });
    fireEvent.click(await dialog.findByRole("button", { name: copy["inbox.cancelledScheduledPutBack"] }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(copy["inbox.cancelledScheduledGone"]));
    expect(listCancelledScheduled).toHaveBeenCalledTimes(2);
    expect(dialog.getByLabelText(copy["inbox.composerPlaceholder"])).toHaveValue("");
    expect(dialog.queryByText(heading(copy, 1))).not.toBeInTheDocument();
  });

  // #12282: nothing is put back while a send is still running.
  it("holds Put back while a send is pending", async () => {
    // Say yes to any replace prompt, so only the pending write can stop it.
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { dialog, onSendMessage, messagingApi, copy } = thread();
    onSendMessage.mockImplementation(() => new Promise(() => {}));
    const putBack = await dialog.findByRole("button", { name: copy["inbox.cancelledScheduledPutBack"] });
    const box = dialog.getByLabelText(copy["inbox.composerPlaceholder"]);
    fireEvent.change(box, { target: { value: "On my way" } });
    fireEvent.click(dialog.getByRole("button", { name: copy["inbox.send"] }));
    await waitFor(() => expect(onSendMessage).toHaveBeenCalled());
    fireEvent.click(putBack);
    await act(async () => { await Promise.resolve(); });
    expect(messagingApi.listCancelledScheduled).toHaveBeenCalledTimes(1);
    expect(box).not.toHaveValue("Bring the overtime log Friday");
  });

  // #12294: a Put back whose re-read answers after the reader closed,
  // or after the session ended, applies nothing and says nothing.
  describe("a Put back whose re-read answers late", () => {
    const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
    const storedDraft = () => readMessageDraft(messageDraftKey("member-1", "steward", "conv-1"));

    it("does not land over text typed in a reopened reader, and asks nothing", async () => {
      const late = deferred();
      const listCancelledScheduled = vi.fn().mockResolvedValueOnce([cancelled]).mockImplementationOnce(() => late.promise).mockResolvedValue([cancelled]);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      const { dialog, onNotice, copy } = thread({ listCancelledScheduled });
      fireEvent.click(await dialog.findByRole("button", { name: copy["inbox.cancelledScheduledPutBack"] }));
      await waitFor(() => expect(listCancelledScheduled).toHaveBeenCalledTimes(2));
      fireEvent.click(dialog.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

      fireEvent.click(screen.getByText("Step 2 answer is due.", { selector: ".inbox-row__preview" }));
      const reopened = within(await screen.findByRole("dialog"));
      const box = reopened.getByLabelText(copy["inbox.composerPlaceholder"]);
      fireEvent.change(box, { target: { value: "A newer note" } });
      await act(async () => late.resolve([cancelled]));
      await act(async () => { await Promise.resolve(); });
      expect(box).toHaveValue("A newer note");
      expect(storedDraft()).toBe("A newer note");
      expect(confirm).not.toHaveBeenCalled();
      expect(onNotice).not.toHaveBeenCalledWith(copy["inbox.cancelledScheduledRestored"]);
    });

    it("does not refill a draft after the session ended", async () => {
      const late = deferred();
      const listCancelledScheduled = vi.fn().mockResolvedValueOnce([cancelled]).mockImplementationOnce(() => late.promise);
      const { dialog, onNotice, copy } = thread({ listCancelledScheduled });
      fireEvent.click(await dialog.findByRole("button", { name: copy["inbox.cancelledScheduledPutBack"] }));
      await waitFor(() => expect(listCancelledScheduled).toHaveBeenCalledTimes(2));
      // Sign-out (or another account) ends the draft session; App then
      // remounts the route, which this unmount stands in for.
      act(() => { endMessageDraftSession(); });
      cleanup();
      await act(async () => late.resolve([cancelled]));
      await act(async () => { await Promise.resolve(); });
      expect(storedDraft() ?? "").toBe("");
      // Ledger 1040, #12294: a detached setter writes the
      // device-parity state, not the draft map, so check that too.
      expect(deviceParityValue("messages.steward.member-1.conv-1.draft") ?? "").toBe("");
      expect(onNotice).not.toHaveBeenCalledWith(copy["inbox.cancelledScheduledRestored"]);
    });

    it("drops the late answer silently even while the same reader stays open after the session ended", async () => {
      const late = deferred();
      const listCancelledScheduled = vi.fn().mockResolvedValueOnce([cancelled]).mockImplementationOnce(() => late.promise);
      const { dialog, onNotice, copy } = thread({ listCancelledScheduled });
      fireEvent.click(await dialog.findByRole("button", { name: copy["inbox.cancelledScheduledPutBack"] }));
      await waitFor(() => expect(listCancelledScheduled).toHaveBeenCalledTimes(2));
      act(() => { endMessageDraftSession(); });
      await act(async () => late.resolve([cancelled]));
      await act(async () => { await Promise.resolve(); });
      expect(dialog.getByLabelText(copy["inbox.composerPlaceholder"])).toHaveValue("");
      expect(onNotice).not.toHaveBeenCalledWith(copy["inbox.cancelledScheduledRestored"]);
    });
  });

  it("reads the cancelled list once per opening, not on unrelated parent renders", async () => {
    const { dialog, messagingApi, copy, rerenderParent } = thread();
    await dialog.findByText(heading(copy, 1));
    expect(messagingApi.listCancelledScheduled).toHaveBeenCalledTimes(1);
    rerenderParent();
    rerenderParent();
    await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
    expect(messagingApi.listCancelledScheduled).toHaveBeenCalledTimes(1);
  });

  it("asks before replacing different text already in the message box", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const { dialog, copy } = thread();
    const box = dialog.getByLabelText(copy["inbox.composerPlaceholder"]);
    fireEvent.change(box, { target: { value: "Something new" } });
    const putBack = await dialog.findByRole("button", { name: copy["inbox.cancelledScheduledPutBack"] });
    fireEvent.click(putBack);
    await waitFor(() => expect(confirm).toHaveBeenLastCalledWith(copy["inbox.cancelledScheduledReplace"]));
    expect(box).toHaveValue("Something new");
    fireEvent.click(putBack);
    await waitFor(() => expect(box).toHaveValue("Bring the overtime log Friday"));
  });

  it("offers nothing for a cancelled send whose text was removed", async () => {
    const listCancelledScheduled = vi.fn().mockResolvedValue([{ ...cancelled, body: "" }, { ...cancelled, id: "sched-8", redacted_at: "2026-09-02T10:00:00Z" }]);
    const { dialog, copy } = thread({ listCancelledScheduled });
    await waitFor(() => expect(listCancelledScheduled).toHaveBeenCalled());
    expect(dialog.queryByRole("button", { name: copy["inbox.cancelledScheduledPutBack"] })).not.toBeInTheDocument();
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("listCancelledScheduledMemberMessages", () => {
  it("filters to the conversation's cancelled rows with text, newest first, before the limit", async () => {
    const calls = [];
    const query = new Proxy({}, { get(_, key) {
      if (key === "then") return (resolve) => resolve({ data: [cancelled], error: null });
      return (...args) => { calls.push([key, ...args]); return query; };
    } });
    const client = { from: vi.fn(() => query) };
    expect(await listCancelledScheduledMemberMessages(client, "conv-1")).toEqual([cancelled]);
    expect(client.from).toHaveBeenCalledWith("member_scheduled_messages");
    expect(calls).toEqual([
      ["select", "id,conversation_id,sender_kind,body,scheduled_for,status,created_at"],
      ["eq", "conversation_id", "conv-1"],
      ["eq", "status", "cancelled"],
      ["not", "body", "is", null],
      ["is", "redacted_at", null],
      ["order", "created_at", { ascending: false }],
      ["order", "id", { ascending: false }],
      ["limit", CANCELLED_SCHEDULED_SHOWN],
    ]);
    expect(CANCELLED_SCHEDULED_SHOWN).toBe(10);
  });

  it("narrows to one sender kind before ordering and the limit when asked", async () => {
    const calls = [];
    const query = new Proxy({}, { get(_, key) {
      if (key === "then") return (resolve) => resolve({ data: [], error: null });
      return (...args) => { calls.push([key, ...args]); return query; };
    } });
    await listCancelledScheduledMemberMessages({ from: () => query }, "conv-1", { senderKind: "steward" });
    expect(calls.map(([key, ...args]) => [key, args[0]])).toEqual([
      ["select", "id,conversation_id,sender_kind,body,scheduled_for,status,created_at"],
      ["eq", "conversation_id"], ["eq", "status"], ["not", "body"], ["is", "redacted_at"],
      ["eq", "sender_kind"], ["order", "created_at"], ["order", "id"], ["limit", CANCELLED_SCHEDULED_SHOWN],
    ]);
    expect(calls[5]).toEqual(["eq", "sender_kind", "steward"]);
  });

  it("raises a failed read instead of returning an empty list", async () => {
    const query = new Proxy({}, { get(_, key) {
      if (key === "then") return (resolve) => resolve({ data: null, error: { message: "offline" } });
      return () => query;
    } });
    await expect(listCancelledScheduledMemberMessages({ from: () => query }, "conv-1")).rejects.toThrow();
  });
});

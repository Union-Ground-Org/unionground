// REQ-UG-DELETE-ARCHIVES-INSTEAD-20261130 (#11120): a steward's
// cancelled scheduled send keeps its row, so its text can go back in the
// thread's reply box. Putting it back never sends or schedules it.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StewardView } from "../src/views/StewardView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n/allLanguages.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const desk = {
  queue: [],
  threads: [{
    id: "conv-1", memberName: "Renata Cole", memberInitials: "RC", preview: "They mandated me again last night.",
    updatedAt: "2026-07-21T09:00:00Z", awaitingReply: true,
    messages: [{ id: "m-1", sender_kind: "member", sender_name: "Renata Cole", body: "They mandated me again last night.", created_at: "2026-07-21T09:00:00Z" }],
  }],
  broadcasts: [],
  formsInbox: [],
  kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 1, broadcasts30d: 0 },
};
const cancelled = { id: "sched-9", conversation_id: "conv-1", sender_kind: "steward", body: "Bring the overtime log Friday", scheduled_for: "2099-09-18T12:00:00Z", status: "cancelled", created_at: "2026-09-01T10:00:00Z" };

function makeApi(extra = {}) {
  return {
    loadDesk: vi.fn().mockResolvedValue(desk),
    reply: vi.fn().mockResolvedValue({}),
    schedule: vi.fn().mockResolvedValue({ id: "scheduled-1" }),
    listScheduled: vi.fn().mockResolvedValue([]),
    listCancelledScheduled: vi.fn().mockResolvedValue([cancelled]),
    toggleReaction: vi.fn(), toggleSaved: vi.fn(), remind: vi.fn(),
    ...extra,
  };
}

async function openThread(api, lang = "en", named = null) {
  const onNotice = vi.fn();
  const tree = (current) => <LanguageProvider lang={lang}><StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={current} conversationItemsApi={named} onNotice={onNotice} /></LanguageProvider>;
  const view = render(tree(api));
  fireEvent.click(await screen.findByText("They mandated me again last night."));
  const dialog = within(await screen.findByRole("dialog", { name: "Renata Cole" }));
  return { dialog, onNotice, copy: catalogue[lang], rerenderParent: () => view.rerender(tree({ ...api })) };
}

describe.each(["en", "es"])("Put back owns only the reply it started with (%s)", (lang) => {
  const form = { kind: "form", id: "form-a", title: "Original form", status: "submitted" };
  const task = { kind: "task", id: "task-b", title: "New task", status: "todo" };

  it.each(["removal", "newer item and key", "sent reply"])("ignores a late answer after %s", async (change) => {
    const read = Promise.withResolvers();
    const api = makeApi({ listCancelledScheduled: vi.fn().mockResolvedValueOnce([cancelled]).mockReturnValueOnce(read.promise) });
    const named = {
      scopeKey: "steward-1", cards: async () => ({ cards: [] }), items: async () => ({ items: [form, task], nextCursor: null }),
      send: vi.fn().mockResolvedValue({ message: { id: "sent", sender_kind: "steward" } }),
    };
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { dialog, copy, onNotice } = await openThread(api, lang, named);
    const box = dialog.getByPlaceholderText(copy["steward.threadPlaceholder"]);
    const attach = async (title) => {
      fireEvent.click(dialog.getByRole("button", { name: lang === "en" ? "Attach a task or form" : "Adjuntar una tarea o formulario" }));
      fireEvent.click(await screen.findByRole("button", { name: new RegExp(title) }));
    };
    const send = async () => { await act(async () => { fireEvent.submit(box.form); }); };
    await attach(form.title);
    if (change === "sent reply") fireEvent.change(box, { target: { value: "Already sent" } });
    fireEvent.click(await dialog.findByRole("button", { name: copy["steward.cancelledScheduledPutBack"] }));
    expect(api.listCancelledScheduled.mock.results.at(-1).value).toBe(read.promise);
    if (change === "sent reply") {
      await send();
      expect(named.send).toHaveBeenCalledWith(expect.objectContaining({ item: form, body: "Already sent" }));
    } else {
      fireEvent.click(dialog.getByRole("button", { name: lang === "en" ? "Remove attached item" : "Quitar elemento adjunto" }));
    }
    if (change === "newer item and key") {
      await attach(task.title);
      fireEvent.change(box, { target: { value: "New words" } });
      named.send.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      await send();
      expect(named.send).toHaveBeenCalledWith(expect.objectContaining({ item: task, body: "New words", operationId: expect.any(String) }));
    }
    await act(async () => read.resolve([cancelled]));
    expect.soft(confirm).not.toHaveBeenCalled();
    expect.soft(onNotice).not.toHaveBeenCalledWith(copy["steward.cancelledScheduledRestored"]);
    if (change === "newer item and key") {
      expect.soft(box).toHaveValue("New words");
      await send();
      expect(named.send.mock.calls[1]).toEqual(named.send.mock.calls[0]);
      expect(api.reply).not.toHaveBeenCalled();
    } else {
      expect.soft(box).toHaveValue("");
      fireEvent.change(box, { target: { value: "Plain words" } });
      await send();
      expect(api.reply).toHaveBeenCalledWith("conv-1", "Plain words", expect.any(String));
      expect(named.send).toHaveBeenCalledTimes(change === "sent reply" ? 1 : 0);
    }
  });
});

describe("a steward's cancelled scheduled messages", () => {
  it.each(["en", "es"])("puts a cancelled send's text back in the reply box without sending or scheduling it (%s)", async (lang) => {
    const api = makeApi();
    const { dialog, onNotice, copy } = await openThread(api, lang);
    const archive = (await dialog.findByText(copy["steward.cancelledScheduled"].replace("{count}", "1"))).closest("details");
    expect(within(archive).getByText(/Bring the overtime log Friday/)).toBeInTheDocument();
    expect(api.listCancelledScheduled).toHaveBeenCalledWith("conv-1", { senderKind: "steward" });
    fireEvent.click(within(archive).getByRole("button", { name: copy["steward.cancelledScheduledPutBack"] }));
    await waitFor(() => expect(dialog.getByPlaceholderText(copy["steward.threadPlaceholder"])).toHaveValue("Bring the overtime log Friday"));
    expect(dialog.getByLabelText(new RegExp(`^${copy["inbox.scheduleFor"]} \\(`))).toHaveValue("");
    expect(onNotice).toHaveBeenCalledWith(copy["steward.cancelledScheduledRestored"]);
    expect(api.reply).not.toHaveBeenCalled();
    expect(api.schedule).not.toHaveBeenCalled();
  });

  it.each(["en", "es"])("Put back asks before replacing an unchanged reply (%s)", async (lang) => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const api = makeApi();
    const { dialog, copy } = await openThread(api, lang);
    const box = dialog.getByPlaceholderText(copy["steward.threadPlaceholder"]);
    fireEvent.change(box, { target: { value: "Something new" } });
    const putBack = await dialog.findByRole("button", { name: copy["steward.cancelledScheduledPutBack"] });
    fireEvent.click(putBack);
    await waitFor(() => expect(confirm).toHaveBeenLastCalledWith(copy["steward.cancelledScheduledReplace"]));
    expect(box).toHaveValue("Something new");
    fireEvent.click(putBack);
    await waitFor(() => expect(box).toHaveValue("Bring the overtime log Friday"));
    await act(async () => { fireEvent.submit(box.form); });
    expect(api.reply).toHaveBeenCalledWith("conv-1", cancelled.body, expect.any(String));
  });

  it("lists a send cancelled in this thread once the cancel is confirmed", async () => {
    const pending = { ...cancelled, id: "sched-1", body: "Send tonight", status: "pending" };
    const api = makeApi({
      listScheduled: vi.fn().mockResolvedValue([pending]),
      listCancelledScheduled: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([{ ...pending, status: "cancelled" }]),
      cancelScheduled: vi.fn().mockResolvedValue({ cancelled: true }),
    });
    const { dialog, copy } = await openThread(api);
    fireEvent.click(await dialog.findByRole("button", { name: copy["inbox.cancelScheduled"] }));
    await waitFor(() => expect(api.cancelScheduled).toHaveBeenCalledWith("sched-1"));
    const archive = (await dialog.findByText(copy["steward.cancelledScheduled"].replace("{count}", "1"))).closest("details");
    expect(within(archive).getByText(/Send tonight/)).toBeInTheDocument();
    expect(dialog.queryByRole("region", { name: copy["inbox.scheduledMessages"] })).not.toBeInTheDocument();
  });

  it("says when the cancelled list could not be read, and offers nothing to put back", async () => {
    const api = makeApi({ listCancelledScheduled: vi.fn().mockRejectedValue(new Error("offline")) });
    const { dialog, copy } = await openThread(api);
    expect(await dialog.findByText(copy["steward.cancelledScheduledLoadFailed"])).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: copy["steward.cancelledScheduledPutBack"] })).not.toBeInTheDocument();
  });

  it("keeps the shown rows beside a notice when a refresh fails", async () => {
    const pending = { ...cancelled, id: "sched-1", body: "Send tonight", status: "pending" };
    const api = makeApi({
      listScheduled: vi.fn().mockResolvedValue([pending]),
      listCancelledScheduled: vi.fn().mockResolvedValueOnce([cancelled]).mockRejectedValue(new Error("offline")),
      cancelScheduled: vi.fn().mockResolvedValue({ cancelled: true }),
    });
    const { dialog, copy } = await openThread(api);
    await dialog.findByText(copy["steward.cancelledScheduled"].replace("{count}", "1"));
    fireEvent.click(await dialog.findByRole("button", { name: copy["inbox.cancelScheduled"] }));
    expect(await dialog.findByText(copy["steward.cancelledScheduledLoadFailed"])).toBeInTheDocument();
    // The count and times stay; text the failed refresh could not confirm does not.
    expect(dialog.getByText(copy["steward.cancelledScheduled"].replace("{count}", "1"))).toBeInTheDocument();
    expect(dialog.queryByText(/Bring the overtime log Friday/)).not.toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: copy["steward.cancelledScheduledPutBack"] })).not.toBeInTheDocument();
    expect(dialog.queryByText(/Send tonight/)).not.toBeInTheDocument();
  });

  // #12282: the desk lists steward replies only, never the same
  // person's member-hat sends in their own conversation.
  it("asks for steward replies only and drops any other sender kind", async () => {
    const api = makeApi({ listCancelledScheduled: vi.fn().mockResolvedValue([cancelled, { ...cancelled, id: "sched-m", sender_kind: "member", body: "My own member note" }]) });
    const { dialog, copy } = await openThread(api);
    await dialog.findByText(copy["steward.cancelledScheduled"].replace("{count}", "1"));
    expect(api.listCancelledScheduled).toHaveBeenCalledWith("conv-1", { senderKind: "steward" });
    expect(dialog.queryByText(/My own member note/)).not.toBeInTheDocument();
  });

  it("re-reads before putting back, and refuses a reply the server no longer returns", async () => {
    const api = makeApi({ listCancelledScheduled: vi.fn().mockResolvedValueOnce([cancelled]).mockResolvedValue([]) });
    const { dialog, onNotice, copy } = await openThread(api);
    fireEvent.click(await dialog.findByRole("button", { name: copy["steward.cancelledScheduledPutBack"] }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(copy["steward.cancelledScheduledGone"]));
    expect(dialog.getByPlaceholderText(copy["steward.threadPlaceholder"])).toHaveValue("");
  });

  it("holds Put back while a reply is being sent", async () => {
    // Say yes to any replace prompt, so only the pending write can stop it.
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const api = makeApi({ reply: vi.fn(() => new Promise(() => {})) });
    const { dialog, copy } = await openThread(api);
    const putBack = await dialog.findByRole("button", { name: copy["steward.cancelledScheduledPutBack"] });
    const box = dialog.getByPlaceholderText(copy["steward.threadPlaceholder"]);
    fireEvent.change(box, { target: { value: "On it today." } });
    fireEvent.click(dialog.getByRole("button", { name: copy["steward.threadSend"] }));
    await waitFor(() => expect(api.reply).toHaveBeenCalled());
    fireEvent.click(putBack);
    await act(async () => { await Promise.resolve(); });
    expect(api.listCancelledScheduled).toHaveBeenCalledTimes(1);
    expect(box).toHaveValue("On it today.");
  });

  // #12294 (same shape checked here): a late re-read after the
  // thread closed applies nothing and says nothing.
  it("applies nothing and says nothing when the re-read answers after the thread closed", async () => {
    let resolveLate;
    const api = makeApi({ listCancelledScheduled: vi.fn().mockResolvedValueOnce([cancelled])
      .mockImplementationOnce(() => new Promise((resolve) => { resolveLate = resolve; })).mockResolvedValue([]) });
    const { dialog, onNotice, copy } = await openThread(api);
    fireEvent.click(await dialog.findByRole("button", { name: copy["steward.cancelledScheduledPutBack"] }));
    await waitFor(() => expect(api.listCancelledScheduled).toHaveBeenCalledTimes(2));
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Renata Cole" })).not.toBeInTheDocument());
    await act(async () => resolveLate([]));
    await act(async () => { await Promise.resolve(); });
    expect(onNotice).not.toHaveBeenCalledWith(copy["steward.cancelledScheduledGone"]);
    expect(onNotice).not.toHaveBeenCalledWith(copy["steward.cancelledScheduledRestored"]);
  });

  // Ledger 1040, #12294: App advances the session before React
  // unmounts the route; a re-read answering in that gap applies and says
  // nothing, whichever comes first inside the same React batch.
  it.each([
    ["the session ends, then the read answers", (end, answer) => { end(); answer(); }],
    ["the read answers, then the session ends", (end, answer) => { answer(); end(); }],
  ])("applies nothing and says nothing when %s in one batch", async (_order, inOrder) => {
    for (const rows of [[], [cancelled]]) {
      let resolveLate;
      const api = makeApi({ listCancelledScheduled: vi.fn().mockResolvedValueOnce([cancelled])
        .mockImplementationOnce(() => new Promise((resolve) => { resolveLate = resolve; })) });
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      const { dialog, onNotice, copy } = await openThread(api);
      const box = dialog.getByPlaceholderText(copy["steward.threadPlaceholder"]);
      fireEvent.click(await dialog.findByRole("button", { name: copy["steward.cancelledScheduledPutBack"] }));
      await waitFor(() => expect(api.listCancelledScheduled).toHaveBeenCalledTimes(2));
      await act(async () => inOrder(() => endMessageDraftSession(), () => resolveLate(rows)));
      await act(async () => { await Promise.resolve(); });
      expect(box).toHaveValue("");
      expect(onNotice).not.toHaveBeenCalledWith(copy["steward.cancelledScheduledGone"]);
      expect(onNotice).not.toHaveBeenCalledWith(copy["steward.cancelledScheduledRestored"]);
      expect(confirm).not.toHaveBeenCalled();
      cleanup();
      confirm.mockRestore();
    }
  });

  it("reads the cancelled list once per opening, not on unrelated parent renders", async () => {
    const api = makeApi();
    const { dialog, copy, rerenderParent } = await openThread(api);
    await dialog.findByText(copy["steward.cancelledScheduled"].replace("{count}", "1"));
    expect(api.listCancelledScheduled).toHaveBeenCalledTimes(1);
    rerenderParent();
    rerenderParent();
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBeInTheDocument());
    expect(api.listCancelledScheduled).toHaveBeenCalledTimes(1);
  });

  it("offers nothing for a cancelled send whose text was removed", async () => {
    const api = makeApi({ listCancelledScheduled: vi.fn().mockResolvedValue([{ ...cancelled, body: "" }, { ...cancelled, id: "sched-8", body: null }]) });
    const { dialog, copy } = await openThread(api);
    await waitFor(() => expect(api.listCancelledScheduled).toHaveBeenCalled());
    expect(dialog.queryByRole("button", { name: copy["steward.cancelledScheduledPutBack"] })).not.toBeInTheDocument();
  });
});

// Ledger 1482: the steward's schedule field names the thread's zone and reads
// the time typed in it (New York here, EDT in August), not in the browser's
// zone; a time that zone skips is refused before anything is saved.
describe("a steward's schedule time", () => {
  it("is read in the thread's zone and refused when that zone skips it", async () => {
    const api = makeApi();
    const { dialog, copy } = await openThread(api);
    const box = dialog.getByPlaceholderText(copy["steward.threadPlaceholder"]);
    fireEvent.change(box, { target: { value: "Bring the log" } });
    fireEvent.change(dialog.getByLabelText(new RegExp(`^${copy["inbox.scheduleFor"]} \\(`)), { target: { value: "2099-03-08T02:30" } });
    fireEvent.submit(box.closest("form"));
    expect(await dialog.findByText(copy["inbox.scheduleTimeInvalid"])).toBeInTheDocument();
    expect(api.schedule).not.toHaveBeenCalled();
    expect(box).toHaveValue("Bring the log");
    fireEvent.change(dialog.getByLabelText(new RegExp(`^${copy["inbox.scheduleFor"]} \\(`)), { target: { value: "2099-08-12T12:30" } });
    expect(dialog.getByLabelText(`${copy["inbox.scheduleFor"]} (EDT)`)).toHaveValue("2099-08-12T12:30");
    fireEvent.submit(box.closest("form"));
    await waitFor(() => expect(api.schedule).toHaveBeenCalledWith("conv-1", "Bring the log", "2099-08-12T16:30:00.000Z", expect.any(String)));
  });
});

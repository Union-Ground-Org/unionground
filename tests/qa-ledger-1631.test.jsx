import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QaRemovalControl } from "../src/features/qa/QaRemoval.jsx";
import { createInMemoryQaStore } from "../src/features/qa/store.js";
import { createQaStoreAdapter } from "../src/features/qa/adapter.js";

const author = { userId: "author", organizationId: "org", chapterId: "chapter", organizationStatus: "active", membershipStatus: "active", mfaSatisfied: true, organizationRoles: [], chapterRoles: [] };
const officer = { ...author, userId: "officer", chapterRoles: ["steward"] };

describe("Q&A ledger 1631 follow-up", () => {
  it("finds a live reply beyond the detail projection and excludes it after archive or removal", async () => {
    let now = Date.UTC(2026, 11, 11);
    const store = createInMemoryQaStore({ clock: { now: () => now++ } });
    const api = createQaStoreAdapter(store, author);
    const id = (await api.ask({ title: "Fictional search question", body: "Fictional question with a bounded detail view." })).value.id;
    for (let index = 0; index < 100; index += 1) {
      expect((await api.followUp({ questionId: id, body: `Fictional ordinary reply number ${index}.` })).ok).toBe(true);
    }
    const needle = "uncommonlaterreply";
    await api.followUp({ questionId: id, body: `Fictional ${needle} beyond the first hundred replies.` });
    const replyId = store.audits.at(-1).metadata.replyId;
    const detail = (await api.get(id)).value;
    expect(detail.replies).toHaveLength(100);
    expect(detail.replies.some((reply) => reply.body.includes(needle))).toBe(false);
    const query = { query: needle, status: "all", sort: "newest" };
    expect((await api.list(query)).value.map((row) => row.id)).toEqual([id]);
    await api.setReplyArchived({ replyId, archived: true });
    expect((await api.list(query)).value).toEqual([]);
    await api.setReplyArchived({ replyId, archived: false });
    expect((await api.list(query)).value.map((row) => row.id)).toEqual([id]);
    store.removeReply(officer, { replyId, reason: "Fictional duplicate reply." });
    expect((await api.list(query)).value).toEqual([]);
    const notice = (await api.ask({ title: "Fictional independent notice", body: "Fictional notice that remains outside the live search." })).value.id;
    store.removeQuestion(officer, { questionId: notice, reason: "Fictional duplicate question." });
    expect((await api.list(query)).value).toEqual([expect.objectContaining({ id: notice, title: "", body: "", removedAt: expect.any(String) })]);
  });

  it.each([
    ["en", "Remove question", "Reason for removal", "Confirm removal", "Pasted text beyond the limit is cut."],
    ["es", "Retirar pregunta", "Motivo del retiro", "Confirmar retiro", "El texto pegado que supere el límite se recorta."],
  ])("%s allows the full Unicode reason and retains an over-limit draft", async (lang, remove, label, confirm, pasteHint) => {
    const onConfirm = vi.fn().mockResolvedValue(false);
    render(<QaRemovalControl lang={lang} kind="question" pending={false} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: remove }));
    const input = screen.getByLabelText(label);
    expect(input).not.toHaveAccessibleDescription(expect.stringContaining(pasteHint));
    const reason = "😀".repeat(1000);
    // Native maxlength counts UTF-16 units: a valid 1,000-code-point reason
    // must fit that native boundary before the code-point validator runs.
    expect(input.maxLength < 0 || input.maxLength >= reason.length).toBe(true);
    fireEvent.change(input, { target: { value: reason } });
    fireEvent.click(screen.getByRole("button", { name: confirm }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(reason));
    expect(input).toHaveValue(reason);
    const draft = reason + "😀";
    // JSDOM has no default paste insertion; apply the resulting input value.
    fireEvent.paste(input, { clipboardData: { getData: () => draft } });
    fireEvent.change(input, { target: { value: draft } });
    expect(input).toHaveValue(draft);
    expect(input).toHaveAccessibleDescription(/1[,.]?001/u);
    expect(screen.getByRole("button", { name: confirm })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: confirm }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue(draft);
    onConfirm.mockResolvedValueOnce(true);
    fireEvent.change(input, { target: { value: reason } });
    fireEvent.click(screen.getByRole("button", { name: confirm }));
    await waitFor(() => expect(screen.queryByLabelText(label)).not.toBeInTheDocument());
    expect(onConfirm).toHaveBeenLastCalledWith(reason);
    fireEvent.click(screen.getByRole("button", { name: remove }));
    expect(screen.getByLabelText(label)).toHaveValue("");
  });
});

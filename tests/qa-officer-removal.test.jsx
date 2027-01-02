import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemberQaForum } from "../src/features/qa/MemberQaForum.jsx";
import { questionMatchesQaSearch } from "../src/features/qa/search.js";
import { createInMemoryQaStore } from "../src/features/qa/store.js";
import { createQaRpcAdapter, createQaStoreAdapter } from "../src/features/qa/adapter.js";
import { MemberQaView } from "../src/views/MemberQaView.jsx";
import { OfficerQaView } from "../src/views/OfficerQaView.jsx";
import { buildQaActor } from "../src/lib/mi1QaWiring.js";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";

const member = { userId: "author", organizationId: "org", chapterId: "chapter", organizationStatus: "active", membershipStatus: "active", mfaSatisfied: true, organizationRoles: [], chapterRoles: [] };
const officer = { ...member, userId: "officer", chapterRoles: ["steward"] };
const reason = "Duplicate question; the earlier question is still open.";
const question = { id: "question", title: "Holiday overtime question", body: "When is the overtime paid?", organizationId: "org", chapterId: "chapter", status: "replied", createdAt: "2026-12-10T10:00:00Z", replies: [
  { id: "reply", kind: "follow_up", body: "Does this include weekends?", createdAt: "2026-12-10T11:00:00Z" },
] };
function setup() {
  const store = createInMemoryQaStore();
  const id = store.ask(member, { title: question.title, body: question.body }).value.id;
  return { store, id };
}

describe("officer removal with a reason (#13844)", () => {
  it("requires a reason, keeps a failed draft and submits a trimmed reason once", async () => {
    const onRemoveQuestion = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    render(<MemberQaForum actor={officer} selectedQuestion={question} onRemoveQuestion={onRemoveQuestion} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove question" }));
    const input = screen.getByLabelText("Reason for removal");
    const confirm = screen.getByRole("button", { name: "Confirm removal" });
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    fireEvent.change(input, { target: { value: `  ${reason}  ` } });
    fireEvent.click(confirm);
    await waitFor(() => expect(onRemoveQuestion).toHaveBeenCalledTimes(1));
    expect(onRemoveQuestion).toHaveBeenCalledWith({ questionId: question.id, reason });
    expect(input).toHaveValue(`  ${reason}  `);
    await waitFor(() => expect(confirm).not.toHaveAttribute("aria-busy", "true"));
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByLabelText("Reason for removal")).not.toBeInTheDocument());
  });

  it("offers reply removal in Spanish only to a scoped officer", async () => {
    const remove = vi.fn().mockResolvedValue(true);
    const { rerender } = render(<MemberQaForum lang="es" actor={member} selectedQuestion={question} onRemoveReply={remove} />);
    expect(screen.queryByRole("button", { name: "Retirar respuesta" })).not.toBeInTheDocument();
    rerender(<MemberQaForum lang="es" actor={officer} selectedQuestion={question} onRemoveReply={remove} />);
    fireEvent.click(screen.getByRole("button", { name: "Retirar respuesta" }));
    fireEvent.change(screen.getByLabelText("Motivo del retiro"), { target: { value: "Respuesta duplicada." } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar retiro" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith({ replyId: "reply", reason: "Respuesta duplicada." }));
  });

  it("shows the author's removal notice in place of the question and reply, without original content or actions", () => {
    const removed = { ...question, authoredByMe: true, removedAt: "2026-12-11T00:30:00Z", removalReason: reason };
    const zones = normalizeGroupTimeZones({ released: true, organization: { timeZone: "America/New_York" }, personTimeZone: "America/Los_Angeles" });
    const { rerender } = render(<GroupTimeZonesProvider value={{ zones }}><MemberQaForum actor={member} selectedQuestion={removed} onVote={vi.fn()} onFollowUp={vi.fn()} /></GroupTimeZonesProvider>);
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(screen.getByText("Dec 10, 2026, 4:30 PM PST")).toBeInTheDocument();
    expect(screen.queryByText(question.body)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Upvote|follow-up/i })).not.toBeInTheDocument();
    rerender(<MemberQaForum actor={member} selectedQuestion={{ ...question, replies: [{ ...question.replies[0], authoredByMe: true, deletedAt: removed.removedAt, removedAt: removed.removedAt, removalReason: reason }] }} />);
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(screen.queryByText(question.replies[0].body)).not.toBeInTheDocument();
  });

  it("keeps old author notices outside a full live-question page and every filter", () => {
    const { store, id } = setup();
    for (let i = 0; i < 55; i += 1) store.ask(member, { title: `Fictional newer question ${i}`, body: question.body });
    store.removeQuestion(officer, { questionId: id, reason });
    const all = store.list(member, { query: "", status: "all", sort: "newest" }).value;
    expect(all.filter((row) => !row.removedAt)).toHaveLength(50);
    expect(all.find((row) => row.id === id)).toMatchObject({ body: "", title: "", removalReason: reason });
    const filtered = store.list(member, { query: "No matching live content", status: "accepted", sort: "votes" }).value;
    expect(filtered.map((row) => row.id)).toEqual([id]);
    expect(store.list(officer, { query: "", status: "all", sort: "newest" }).value.some((row) => row.id === id)).toBe(false);
  });

  it("orders author notices by removal time, independently of the original creation order", () => {
    let now = Date.UTC(2026, 11, 10);
    const store = createInMemoryQaStore({ clock: { now: () => now++ } });
    const old = store.ask(member, { title: "Fictional older question", body: question.body }).value.id;
    const newer = store.ask(member, { title: "Fictional newer question", body: question.body }).value.id;
    store.removeQuestion(officer, { questionId: newer, reason });
    store.removeQuestion(officer, { questionId: old, reason });
    expect(store.list(member, { query: "", status: "all", sort: "newest" }).value.map((row) => row.id)).toEqual([old, newer]);
    expect(questionMatchesQaSearch({ ...question, removedAt: "2026-12-10T12:00:00Z" }, "Holiday")).toBe(false);
    expect(questionMatchesQaSearch(question, "Holiday")).toBe(true);
  });

  it("keeps a successful reply removal out of a pending detail reopened after Back", async () => {
    let finishRemoval, finishRead;
    const removal = new Promise((resolve) => { finishRemoval = resolve; });
    const read = new Promise((resolve) => { finishRead = resolve; });
    const api = {
      list: vi.fn().mockResolvedValue({ ok: true, value: [question] }),
      get: vi.fn().mockResolvedValueOnce({ ok: true, value: question }).mockImplementationOnce(() => read),
      removeReply: vi.fn(() => removal),
    };
    render(<MemberQaView actor={officer} api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(question.title) }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove reply" }));
    fireEvent.change(screen.getByLabelText("Reason for removal"), { target: { value: reason } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    await waitFor(() => expect(api.removeReply).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "All questions" }));
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(question.title) }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    await act(async () => { finishRemoval({ ok: true, value: { ...question, replies: [] } }); });
    await act(async () => { finishRead({ ok: true, value: question }); });
    expect(await screen.findByRole("heading", { name: question.title })).toBeInTheDocument();
    expect(screen.queryByText(question.replies[0].body)).not.toBeInTheDocument();
  });

  it("stores who removed a question and its reason, returns only the author's tombstone and blocks restoration", () => {
    const { store, id } = setup();
    expect(store.removeQuestion(officer, { questionId: id, reason }).ok).toBe(true);
    const own = store.get(member, id).value;
    expect(own).toMatchObject({ id, authoredByMe: true, removalReason: reason, title: "", body: "", replies: [] });
    expect(own.removedAt).toBeTruthy();
    expect(store.get(officer, id).code).toBe("not_found");
    expect(store.list(member, { query: "", status: "all", sort: "newest" }).value).toHaveLength(1);
    expect(store.list(officer, { query: "", status: "all", sort: "newest" }).value).toHaveLength(0);
    expect(store.setQuestionArchived(member, { questionId: id, archived: false }).ok).toBe(false);
    expect(store.audits.at(-1)).toMatchObject({ actorUserId: officer.userId, metadata: { reason } });
    expect(JSON.stringify(own)).not.toContain(question.body);
  });

  it("refuses a missing reason, ordinary members and another organization and closes the legacy reasonless path", () => {
    const { store, id } = setup();
    expect(store.removeQuestion(officer, { questionId: id, reason: " \n " }).ok).toBe(false);
    expect(store.removeQuestion(member, { questionId: id, reason }).ok).toBe(false);
    expect(store.removeQuestion({ ...officer, organizationId: "other" }, { questionId: id, reason }).code).toBe("not_found");
    expect(store.deleteQuestion(officer, { questionId: id }).ok).toBe(false);
    expect(store.get(member, id).value.body).toBe(question.body);
  });

  it("hides a removed reply from others and keeps its author's reason without its body", () => {
    const { store, id } = setup();
    store.reply(member, { questionId: id, kind: "follow_up", body: question.replies[0].body });
    const replyId = store.get(member, id).value.replies[0].id;
    expect(store.removeReply(officer, { replyId, reason }).ok).toBe(true);
    expect(store.get(member, id).value.replies[0]).toMatchObject({ removalReason: reason, body: "" });
    expect(store.get(officer, id).value.replies).toHaveLength(0);
    expect(store.setReplyArchived(member, { replyId, archived: false }).ok).toBe(false);
  });

  it("passes a reason only through the new moderation RPC and refuses blank input before dispatch", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { deleted: true, id: "q" } });
    const api = createQaRpcAdapter({ rpc });
    expect((await api.removeQuestion({ questionId: "q", reason: " " })).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    await api.removeQuestion({ questionId: "q", reason: ` ${reason} ` });
    expect(rpc).toHaveBeenCalledWith("remove_member_qa_question", { p_question_id: "q", p_reason: reason });
    for (const invalid of [" ", "x".repeat(1001), "\u200b", "a\u0001b"]) {
      expect((await api.removeReply({ replyId: "r", reason: invalid })).ok).toBe(false);
    }
    expect(rpc).toHaveBeenCalledTimes(1);
    await api.removeReply({ replyId: "r", reason: "Wrong\nquestion." });
    expect(rpc).toHaveBeenLastCalledWith("remove_member_qa_reply", { p_reply_id: "r", p_reason: "Wrong question." });
  });

  it("lets an officer cancel without removing anything and starts the next reason empty", () => {
    const remove = vi.fn();
    render(<MemberQaForum actor={officer} selectedQuestion={question} onRemoveQuestion={remove} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove question" }));
    fireEvent.change(screen.getByLabelText("Reason for removal"), { target: { value: reason } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove question" }));
    expect(screen.getByLabelText("Reason for removal")).toHaveValue("");
  });

  it("wires the officer's removal through the website and shows the author the resulting notice", async () => {
    const { store, id } = setup();
    const staff = buildQaActor({ ...officer, selectedHat: "steward" });
    const author = buildQaActor(member);
    const { unmount } = render(<MemberQaView actor={staff} api={createQaStoreAdapter(store, staff)} />);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(question.title) }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove question" }));
    fireEvent.change(screen.getByLabelText("Reason for removal"), { target: { value: reason } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    expect(await screen.findByText("Removed. The author can see the reason.")).toBeInTheDocument();
    expect(store.get(author, id).value.removalReason).toBe(reason);
    unmount();
    render(<MemberQaView actor={author} api={createQaStoreAdapter(store, author)} />);
    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.queryByText(question.title)).not.toBeInTheDocument();
  });

  it("removes a reply through the website detail while keeping its question", async () => {
    const { store, id } = setup();
    store.reply(member, { questionId: id, kind: "follow_up", body: question.replies[0].body });
    const staff = buildQaActor({ ...officer, selectedHat: "steward" });
    render(<MemberQaView actor={staff} api={createQaStoreAdapter(store, staff)} />);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(question.title) }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove reply" }));
    fireEvent.change(screen.getByLabelText("Reason for removal"), { target: { value: reason } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    expect(await screen.findByText("Removed. The author can see the reason.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: question.title })).toBeInTheDocument();
    expect(screen.queryByText(question.replies[0].body)).not.toBeInTheDocument();
    expect(store.get(member, id).value.replies[0].removalReason).toBe(reason);
  });

  it("wires removal on the officer queue and removes the row after its receipt", async () => {
    const { store, id } = setup();
    const staff = buildQaActor({ ...officer, selectedHat: "steward" });
    render(<OfficerQaView actor={staff} api={createQaStoreAdapter(store, staff)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove question" }));
    fireEvent.change(screen.getByLabelText("Reason for removal"), { target: { value: reason } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    expect(await screen.findByText("Removed. The author can see the reason.")).toBeInTheDocument();
    expect(screen.queryByText(question.title)).not.toBeInTheDocument();
    expect(store.get(member, id).value.removalReason).toBe(reason);
  });

  it("never finds removed question text or the private reason while searching live questions", () => {
    const { store, id } = setup();
    store.ask(member, { title: "Holiday overtime second question", body: question.body });
    store.ask(member, { title: "Holiday overtime third question", body: question.body });
    store.removeQuestion(officer, { questionId: id, reason });
    const query = { query: "Holiday", status: "all", sort: "newest" };
    expect(store.list(member, query).value.filter((row) => !row.removedAt)).toHaveLength(2);
    expect(store.list(member, { ...query, query: reason }).value).toEqual([expect.objectContaining({ id, title: "", body: "", removedAt: expect.any(String) })]);
  });

  it("keeps author reply archives reversible and rechecks authority, separately from final moderation", async () => {
    const { store, id } = setup();
    const api = createQaStoreAdapter(store, member);
    const first = store.reply(officer, { questionId: id, kind: "official", body: "Fictional first official answer." }).value.replies[0].id;
    store.reply(officer, { questionId: id, kind: "official", body: "Fictional second official answer." });
    expect((await api.accept({ questionId: id, replyId: first })).value.status).toBe("accepted");
    const ids = store.get(officer, id).value.replies.map((reply) => reply.id);
    for (const replyId of ids) expect(store.setReplyArchived(officer, { replyId, archived: true }).ok).toBe(true);
    expect(store.get(member, id).value.acceptedReplyId).toBeNull();
    expect(store.listArchivedReplies(officer).value.replies).toHaveLength(2);
    const lostRole = { ...officer, chapterRoles: [] };
    expect(store.setReplyArchived(lostRole, { replyId: first, archived: false }).code).toBe("restore_forbidden");
    const signedOut = { ...officer, userId: null };
    expect(store.setReplyArchived(signedOut, { replyId: first, archived: false }).ok).toBe(false);
    expect(store.listArchivedReplies(signedOut).ok).toBe(false);
    expect(store.setReplyArchived(officer, { replyId: first, archived: false }).ok).toBe(true);
    expect(store.removeReply({ ...officer, userId: "second-officer" }, { replyId: first, reason }).ok).toBe(true);
    expect(store.setReplyArchived(officer, { replyId: first, archived: false }).code).toBe("not_found");
  });

  it("rejects malformed archive receipts and stale moderation errors without claiming success", async () => {
    const rpc = vi.fn();
    const api = createQaRpcAdapter({ rpc });
    rpc.mockResolvedValueOnce({ error: { message: "stale question; reload required" } });
    expect((await api.removeQuestion({ questionId: "q", reason })).code).toBe("conflict");
    for (const invalid of [{ query: "x".repeat(121) }, { sort: "unknown" }]) {
      const calls = rpc.mock.calls.length;
      expect((await api.list(invalid)).ok).toBe(false);
      expect((await createQaStoreAdapter({}, member).list(invalid)).ok).toBe(false);
      expect((await createQaStoreAdapter({}, member).search(invalid)).ok).toBe(false);
      expect(rpc).toHaveBeenCalledTimes(calls);
    }
    rpc.mockResolvedValueOnce({ data: [] });
    await api.list({ status: "open" });
    expect(rpc).toHaveBeenLastCalledWith("list_member_qa_questions", { p_query: "", p_status: "open", p_sort: "newest" });
    rpc.mockResolvedValueOnce({ data: { id: "q", archived: true } });
    expect((await api.setQuestionArchived({ questionId: "q", archived: true })).ok).toBe(true);
    rpc.mockResolvedValueOnce({ error: { code: "42501" } });
    expect((await api.listArchivedReplies()).code).toBe("forbidden");
    rpc.mockResolvedValueOnce({ error: { code: "42501" } });
    expect((await api.setReplyArchived({ replyId: "r", archived: false })).code).toBe("forbidden");
    rpc.mockResolvedValueOnce({ data: { id: "wrong", archived: false } });
    expect((await api.setReplyArchived({ replyId: "r", archived: false })).ok).toBe(false);
    rpc.mockResolvedValueOnce({ data: { id: "r", archived: false } });
    expect((await api.setReplyArchived({ replyId: "r", archived: false })).ok).toBe(true);
  });

  it.each(["question", "reply", "queue"])("ignores a late %s removal receipt after the screen is unmounted", async (kind) => {
    const { store, id } = setup();
    store.reply(member, { questionId: id, kind: "follow_up", body: question.replies[0].body });
    const staff = buildQaActor({ ...officer, selectedHat: "steward" });
    const api = createQaStoreAdapter(store, staff);
    let settle;
    const removal = new Promise((resolve) => { settle = resolve; });
    const method = kind === "reply" ? "removeReply" : "removeQuestion";
    api[method] = vi.fn(() => removal);
    const read = kind === "queue" ? "officerQueue" : "list";
    api[read] = vi.fn(api[read]);
    const { unmount } = render(kind === "queue" ? <OfficerQaView actor={staff} api={api} /> : <MemberQaView actor={staff} api={api} />);
    if (kind !== "queue") fireEvent.click(await screen.findByRole("button", { name: new RegExp(question.title) }));
    fireEvent.click(await screen.findByRole("button", { name: kind === "reply" ? "Remove reply" : "Remove question" }));
    fireEvent.change(screen.getByLabelText("Reason for removal"), { target: { value: reason } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    await waitFor(() => expect(api[method]).toHaveBeenCalledTimes(1));
    const reads = api[read].mock.calls.length;
    unmount();
    render(<p>Another person's screen</p>);
    await act(async () => { settle({ ok: true, value: { id } }); await removal; });
    expect(api[read]).toHaveBeenCalledTimes(reads);
    expect(screen.getByText("Another person's screen")).toBeInTheDocument();
    expect(screen.queryByText("Removed. The author can see the reason.")).not.toBeInTheDocument();
  });

  it("keeps an officer queue refusal and reason on screen so it can be corrected", async () => {
    const { store } = setup();
    const staff = buildQaActor({ ...officer, selectedHat: "steward" });
    const api = createQaStoreAdapter(store, staff);
    api.removeQuestion = vi.fn().mockResolvedValue({ ok: false, code: "forbidden" });
    render(<OfficerQaView actor={staff} api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove question" }));
    fireEvent.change(screen.getByLabelText("Reason for removal"), { target: { value: reason } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText("Reason for removal")).toHaveValue(reason);
    expect(screen.getByText(question.title)).toBeInTheDocument();
  });

  it("never restores a removed queue row from a Load more request started before removal", async () => {
    const { store, id } = setup();
    const staff = buildQaActor({ ...officer, selectedHat: "steward" });
    const api = createQaStoreAdapter(store, staff);
    const row = store.get(staff, id).value;
    let finishOldRead;
    const oldRead = new Promise((resolve) => { finishOldRead = resolve; });
    api.officerQueue = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { questions: [row], nextAfterCreatedAt: row.createdAt, nextAfterId: id } })
      .mockImplementationOnce(() => oldRead)
      .mockResolvedValue({ ok: true, value: { questions: [] } });
    render(<OfficerQaView embedded actor={staff} api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more questions" }));
    await waitFor(() => expect(api.officerQueue).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "Remove question" }));
    fireEvent.change(screen.getByLabelText("Reason for removal"), { target: { value: reason } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    expect(await screen.findByText("Removed. The author can see the reason.")).toBeInTheDocument();
    await act(async () => { finishOldRead({ ok: true, value: { questions: [row] } }); await oldRead; });
    expect(screen.queryByText(question.title)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove question" })).not.toBeInTheDocument();
  });

  it("ignores an old removal refusal after a replacement connection loads an empty queue", async () => {
    const staff = buildQaActor({ ...officer, selectedHat: "steward" });
    let finishRemoval;
    const removal = new Promise((resolve) => { finishRemoval = resolve; });
    const api = {
      officerQueue: vi.fn().mockResolvedValueOnce({ ok: true, value: [question] }).mockResolvedValue({ ok: true, value: {} }),
      removeQuestion: vi.fn(() => removal),
    };
    const firstClient = {}, replacementClient = {};
    const { rerender } = render(<OfficerQaView actor={staff} api={api} client={firstClient} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove question" }));
    fireEvent.change(screen.getByLabelText("Reason for removal"), { target: { value: reason } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
    await waitFor(() => expect(api.removeQuestion).toHaveBeenCalledTimes(1));
    rerender(<OfficerQaView actor={staff} api={api} client={replacementClient} />);
    await waitFor(() => expect(api.officerQueue).toHaveBeenCalledTimes(2));
    await act(async () => { finishRemoval({ ok: false, code: "forbidden" }); await removal; });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(question.title)).not.toBeInTheDocument();
    expect(screen.queryByText("Removed. The author can see the reason.")).not.toBeInTheDocument();
  });
});

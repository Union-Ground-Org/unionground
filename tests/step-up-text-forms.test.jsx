// #15526: the Messages composer and the form editor through a step-up. App's
// own reset is modelled as App does it: what is typed is carried while the
// prompt's sign-in runs, both draft stores end, and the page mounts anew.
// tests/step-up-keeps-typed-text.test.jsx runs the same in the mounted App.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endFormDraftSession, memberDraftSaves } from "../src/lib/formDraftSessions.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { endMessageDraftSession, messageDraftKey, unsentMessageDrafts, writeMessageDraft } from "../src/lib/messageDrafts.js";
import {
  carryTypedText, duringStepUpSignIn, duringTypedTextWrite, holdTypedText, keepTypedTextOnlyFor, takeTypedText, TypedTextOwnerContext, useStepUpText,
} from "../src/lib/stepUpText.js";
import { FormsView } from "../src/views/FormsView.jsx";
import { MessagesView } from "../src/views/MessagesView.jsx";

const OWNER = { userId: "member-1", organizationId: "org-1" };
async function stepUp(nextUserId = OWNER.userId) {
  await duringStepUpSignIn(async () => {
    carryTypedText({ owner: OWNER, nextUserId, others: unsentMessageDrafts() });
    endFormDraftSession();
    endMessageDraftSession();
  });
  cleanup();
}
const page = (view, owner = OWNER) => render(<LanguageProvider lang="en"><TypedTextOwnerContext.Provider value={owner}>{view}</TypedTextOwnerContext.Provider></LanguageProvider>);

// A sign-out: nothing typed, or still being saved, reaches the next test.
afterEach(() => { cleanup(); carryTypedText({ owner: OWNER, nextUserId: null, others: [] }); endMessageDraftSession(); endFormDraftSession(); localStorage.clear(); window.history.replaceState({}, "", "/"); });

describe("unsent replies", () => {
  const data = {
    member: { id: "member-1" },
    conversations: [{ id: "conv-1", sender: "Campaign committee member", preview: "First thread", messages: [] }],
    broadcasts: [], product: { spaces: [] },
    peerContact: { available: true, incoming: [], conversations: [{ id: "peer-1", peerName: "Alex Rivera", peerInitials: "AR", messages: [], updatedAt: "2026-11-29T10:00:00.000Z" }] },
  };
  const messages = (extra) => { window.history.replaceState({}, "", "/m/messages"); return <MessagesView desktop data={data} onReadConversation={vi.fn()} {...extra} />; };
  const press = (field) => fireEvent.submit(field.closest("form"));
  const open = (name) => fireEvent.click(screen.getByRole("button", { name }));
  const steward = () => { open(/Campaign committee member/); return screen.getByPlaceholderText("Write a message…"); };
  const peer = () => { open(/Alex Rivera/); return screen.getByPlaceholderText("Private message…"); };

  it("are back in their own conversations, the one on screen and the one left earlier", async () => {
    page(messages());
    fireEvent.change(peer(), { target: { value: "For Alex" } });
    fireEvent.change(steward(), { target: { value: "For the committee worker" } });
    await stepUp();
    page(messages());
    expect(steward()).toHaveValue("For the committee worker");
    expect(peer()).toHaveValue("For Alex");
  });

  it("are dropped for another person", async () => {
    page(messages());
    fireEvent.change(steward(), { target: { value: "For the committee worker" } });
    await stepUp("member-2");
    page(messages(), { userId: "member-2", organizationId: "org-1" });
    expect(steward()).toHaveValue("");
  });

  // The words of a reply that may have arrived would look unsent, and its
  // operation key ends with the session: sending again would deliver it twice.
  it.each([
    ["is still being sent", () => new Promise(() => {}), ""],
    ["was sent, with no answer", async () => { throw new TypeError("Failed to fetch"); }, ""],
    ["was answered by a gateway", async () => { throw Object.assign(new Error("Bad gateway"), { status: 502 }); }, ""],
    ["was refused", async () => { throw Object.assign(new Error("step-up required"), { code: "42501", status: 403 }); }, "For Alex"],
  ])("two-person reply that %s", async (_state, send, after) => {
    const api = { send: vi.fn(send) };
    page(messages({ peerContactApi: api }));
    const field = peer();
    fireEvent.change(field, { target: { value: "For Alex" } });
    press(field);
    await waitFor(() => expect(api.send).toHaveBeenCalledOnce());
    await act(async () => { await Promise.resolve(); });
    holdTypedText(OWNER);
    await stepUp();
    page(messages({ peerContactApi: api }));
    expect(peer()).toHaveValue(after);
  });

  it.each([
    ["was sent, with no answer", new TypeError("Failed to fetch"), ""],
    ["was refused", Object.assign(new Error("step-up required"), { code: "42501", status: 403 }), "For the committee worker"],
  ])("steward reply that %s", async (_state, failure, after) => {
    const onSendMessage = vi.fn(async () => { throw failure; });
    page(messages({ onSendMessage }));
    const field = steward();
    fireEvent.change(field, { target: { value: "For the committee worker" } });
    press(field);
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByPlaceholderText("Write a message…")).toHaveValue("For the committee worker"));
    await stepUp();
    page(messages({ onSendMessage }));
    expect(steward()).toHaveValue(after);
  });

  const lost = () => new TypeError("Failed to fetch");
  const refusal = () => Object.assign(new Error("step-up required"), { code: "42501", status: 403 });

  it.each([
    ["was sent, with no answer", lost, ""],
    ["was refused", refusal, "With the form"],
  ])("steward reply with an attached form that %s", async (_state, failure, after) => {
    const item = { kind: "form", id: "form-1", title: "Fictional request", status: "draft" };
    const conversationItemsApi = { scopeKey: "member-1", items: async () => ({ items: [item], nextCursor: null }), cards: async () => ({ cards: [] }), send: vi.fn(async () => { throw failure(); }) };
    page(messages({ conversationItemsApi, staffAccess: true }));
    const field = steward();
    fireEvent.click(await screen.findByRole("button", { name: "Attach a task or form" }));
    fireEvent.click(await screen.findByRole("button", { name: /Fictional request/ }));
    fireEvent.change(field, { target: { value: "With the form" } });
    press(field);
    await waitFor(() => expect(conversationItemsApi.send).toHaveBeenCalledOnce());
    await screen.findByRole("alert");
    await stepUp();
    page(messages({ conversationItemsApi, staffAccess: true }));
    expect(steward()).toHaveValue(after);
  });

  it("steward reply that had no answer the first time, and was refused the second", async () => {
    const onSendMessage = vi.fn().mockRejectedValueOnce(lost()).mockRejectedValueOnce(refusal());
    page(messages({ onSendMessage }));
    const box = () => screen.getByPlaceholderText("Write a message…");
    fireEvent.change(steward(), { target: { value: "For the committee worker" } });
    for (const times of [1, 2]) {
      press(box());
      await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(times));
      await waitFor(() => expect(box()).toHaveValue("For the committee worker"));
    }
    await stepUp();
    page(messages({ onSendMessage }));
    expect(steward()).toHaveValue("");
  });

  it("steward reply typed again in the next session, whatever became of the last one's", async () => {
    const answer = Promise.withResolvers();
    const onSendMessage = vi.fn(() => answer.promise);
    page(messages({ onSendMessage }));
    const box = () => screen.getByPlaceholderText("Write a message…");
    fireEvent.change(steward(), { target: { value: "Thanks" } });
    press(box());
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledOnce());
    await stepUp();
    page(messages({ onSendMessage }));
    fireEvent.change(steward(), { target: { value: "Thanks" } });
    await act(async () => { answer.reject(lost()); await answer.promise.catch(() => {}); });
    await stepUp();
    page(messages({ onSendMessage }));
    expect(steward()).toHaveValue("Thanks");
  });

  it("steward reply typed again after the conversation answered for the same words", async () => {
    const onSendMessage = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue({});
    page(messages({ onSendMessage }));
    const box = () => screen.getByPlaceholderText("Write a message…");
    fireEvent.change(steward(), { target: { value: "Thanks" } });
    press(box());
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(box()).toHaveValue("Thanks"));
    press(box());
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(box()).toHaveValue(""));
    fireEvent.change(box(), { target: { value: "Thanks" } });
    await stepUp();
    page(messages({ onSendMessage }));
    expect(steward()).toHaveValue("Thanks");
  });

  it("comes back once its words change after a send with no answer", async () => {
    const api = { send: vi.fn(async () => { throw new TypeError("Failed to fetch"); }) };
    page(messages({ peerContactApi: api }));
    const field = peer();
    fireEvent.change(field, { target: { value: "For Alex" } });
    press(field);
    await waitFor(() => expect(api.send).toHaveBeenCalledOnce());
    await act(async () => { await Promise.resolve(); });
    fireEvent.change(peer(), { target: { value: "Something else" } });
    await stepUp();
    page(messages({ peerContactApi: api }));
    expect(peer()).toHaveValue("Something else");
  });

  it("takes the store's words, not a mounted composer's", () => {
    writeMessageDraft(messageDraftKey("member-1", "peer", "peer-1"), "Not sent");
    expect(unsentMessageDrafts().map(([, text]) => text)).toEqual(["Not sent"]);
  });
});

describe("the form editor", () => {
  const row = (answers, extra = {}) => ({ id: "form-1", templateKey: "grievance", status: "draft", answers, revision: 1, settingsScope: {}, ...extra });
  const forms = (rows, onSaveDraft = vi.fn(async () => { throw Object.assign(new Error("step-up required"), { code: "42501" }); })) => (
    <FormsView data={{ member: { id: "member-1", initials: "MV" }, forms: rows }} onSaveDraft={onSaveDraft}
      onSubmit={() => {}} onInviteCosigner={() => {}} onRespondCosign={() => {}} onWithdrawCosign={() => {}} />
  );
  const summary = () => screen.getByLabelText(/Issue summary/);
  const resume = () => { fireEvent.click(screen.getByRole("button", { name: "Resume draft" })); return summary(); };
  const settled = () => waitFor(() => expect(memberDraftSaves.get("member:member-1")?.get("grievance")?.tail ?? null).toBeNull());

  it("has the typed words again in the same draft, and saves them", async () => {
    page(forms([row({ summary: "Stored" })]));
    fireEvent.change(resume(), { target: { value: "Stored, and typed since" } });
    await settled();
    await stepUp();
    const save = vi.fn(async () => ({ formId: "form-1", revision: 2 }));
    page(forms([row({ summary: "Stored" })], save));
    expect(resume()).toHaveValue("Stored, and typed since");
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ formId: "form-1", answers: expect.objectContaining({ summary: "Stored, and typed since" }) })), { timeout: 5000 });
  }, 15000);

  // The first save is stored, the next one refused.
  const storedThenRefused = (formId, revision) => vi.fn()
    .mockResolvedValueOnce({ formId, revision })
    .mockRejectedValue(Object.assign(new Error("step-up required"), { code: "42501" }));
  const openNew = () => { fireEvent.click(screen.getAllByRole("button", { name: /Workplace issue report/ })[0]); return summary(); };

  it("has the words typed after its own last autosave", async () => {
    const save = storedThenRefused("form-1", 2);
    page(forms([row({ summary: "Stored" })], save));
    fireEvent.change(resume(), { target: { value: "Stored, part one" } });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 5000 });
    await settled();
    fireEvent.change(summary(), { target: { value: "Stored, part one, part two" } });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2), { timeout: 5000 });
    await settled();
    holdTypedText(OWNER);
    await stepUp();
    page(forms([row({ summary: "Stored, part one" }, { revision: 2 })]));
    expect(resume()).toHaveValue("Stored, part one, part two");
  }, 20000);

  it("has the words of a new form in the draft its first autosave made, and never in the next new form", async () => {
    const save = storedThenRefused("form-9", 1);
    page(forms([], save));
    fireEvent.change(openNew(), { target: { value: "Part one" } });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 5000 });
    await settled();
    fireEvent.change(summary(), { target: { value: "Part one, part two" } });
    await stepUp();
    page(forms([row({ summary: "Part one" }, { id: "form-9" })]));
    expect(resume()).toHaveValue("Part one, part two");
    cleanup();
    endFormDraftSession();
    page(forms([]));
    expect(openNew()).toHaveValue("");
  }, 20000);

  it("keeps the words of a stored draft out of a new form, when that draft was finished elsewhere", async () => {
    const save = storedThenRefused("form-9", 1);
    page(forms([], save));
    fireEvent.change(openNew(), { target: { value: "Part one" } });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 5000 });
    await settled();
    fireEvent.change(summary(), { target: { value: "Part one, part two" } });
    await stepUp();
    page(forms([]));
    expect(openNew()).toHaveValue("");
  }, 20000);

  it("finds the draft of a first save whose answer never came back", async () => {
    const save = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    page(forms([], save));
    fireEvent.change(openNew(), { target: { value: "Part one" } });
    await waitFor(() => expect(save).toHaveBeenCalled(), { timeout: 5000 });
    await settled();
    fireEvent.change(summary(), { target: { value: "Part one, part two" } });
    await stepUp();
    page(forms([row({ summary: "Part one" }, { id: "form-9" })]));
    expect(resume()).toHaveValue("Part one, part two");
  }, 20000);

  it("does not put a new form's words into an older draft, or keep them for a later one", async () => {
    page(forms([]));
    fireEvent.change(openNew(), { target: { value: "Typed in a new form" } });
    await stepUp();
    page(forms([row({ summary: "An older draft" }, { id: "form-2" })]));
    expect(resume()).toHaveValue("An older draft");
    cleanup();
    endFormDraftSession();
    page(forms([]));
    expect(openNew()).toHaveValue("");
  }, 20000);

  it("does not put them over newer words saved from another device", async () => {
    page(forms([row({ summary: "Stored" })]));
    fireEvent.change(resume(), { target: { value: "Typed here" } });
    await stepUp();
    page(forms([row({ summary: "Changed on the phone" }, { revision: 5 })]));
    expect(resume()).toHaveValue("Changed on the phone");
  });

  it("does not put them into another draft", async () => {
    page(forms([row({ summary: "Stored" })]));
    fireEvent.change(resume(), { target: { value: "Typed here" } });
    await stepUp();
    page(forms([row({ summary: "Stored" }, { id: "form-2" })]));
    expect(resume()).toHaveValue("Stored");
  });
});

describe("the holder", () => {
  it("returns nothing before the sign-in, returns a text once, and keeps nothing without an owner", async () => {
    holdTypedText(OWNER, [["case-note:c1", "A"]]);
    expect(takeTypedText("case-note:c1", OWNER)).toBeUndefined();
    await duringStepUpSignIn(async () => carryTypedText({ owner: OWNER, nextUserId: OWNER.userId, others: [] }));
    expect(takeTypedText("case-note:c2", OWNER)).toBeUndefined();
    expect(takeTypedText("case-note:c1", OWNER)).toBe("A");
    expect(takeTypedText("case-note:c1", OWNER)).toBeUndefined();
    holdTypedText(OWNER, [["case-note:c1", "B"]]);
    holdTypedText(null, [["case-note:c1", "B"]]);
    await duringStepUpSignIn(async () => carryTypedText({ owner: OWNER, nextUserId: OWNER.userId, others: [] }));
    expect(takeTypedText("case-note:c1", OWNER)).toBeUndefined();
  });

  it("forgets everything once another organization asks", async () => {
    await duringStepUpSignIn(async () => carryTypedText({ owner: OWNER, nextUserId: OWNER.userId, others: [["case-note:c1", "A"]] }));
    expect(takeTypedText("case-note:c1", { ...OWNER, organizationId: "org-2" })).toBeUndefined();
    expect(takeTypedText("case-note:c1", OWNER)).toBeUndefined();
  });

  it("stops accepting a sign-in when the prompt's own has failed", async () => {
    holdTypedText(OWNER, [["case-note:c1", "A"]]);
    await expect(duringStepUpSignIn(async () => { throw new Error("step-up-failed"); })).rejects.toThrow("step-up-failed");
    carryTypedText({ owner: OWNER, nextUserId: OWNER.userId, others: [] });
    expect(takeTypedText("case-note:c1", OWNER)).toBeUndefined();
  });

  const KEY = "case-new:chapter-1";
  const comesBack = async () => {
    await duringStepUpSignIn(async () => carryTypedText({ owner: OWNER, nextUserId: OWNER.userId, others: [] }));
    return takeTypedText(KEY, OWNER);
  };
  it.each([
    ["is saved", (settle) => settle.resolve("saved"), undefined],
    ["has no answer", (settle) => settle.reject(new TypeError("Failed to fetch")), undefined],
    ["is refused", (settle) => settle.reject(Object.assign(new Error("no"), { code: "42501", status: 403 })), "A"],
  ])("held while its record is being saved, then the save %s", async (_state, settle, after) => {
    const write = Promise.withResolvers();
    const saving = duringTypedTextWrite(KEY, () => write.promise).catch(() => {});
    holdTypedText(OWNER, [[KEY, "A"]]);
    settle(write);
    await saving;
    expect(await comesBack()).toBe(after);
  });

  it("does not return a text whose save is still on its way", async () => {
    void duringTypedTextWrite(KEY, () => new Promise(() => {}));
    holdTypedText(OWNER, [[KEY, "A"]]);
    expect(await comesBack()).toBeUndefined();
  });

  it("starts the next session without the last one's unanswered saves", async () => {
    void duringTypedTextWrite(KEY, () => new Promise(() => {}), { sent: () => true });
    await duringTypedTextWrite(KEY, async () => { throw new TypeError("Failed to fetch"); }, { sent: () => true }).catch(() => {});
    expect(await comesBack()).toBeUndefined();
    holdTypedText(OWNER, [[KEY, "A"]]);
    expect(await comesBack()).toBe("A");
  });

  // A form as the pages write one: `text` is what its box holds.
  function Box({ text, restore = () => {} }) {
    useStepUpText(KEY, () => text, restore);
    return null;
  }
  const box = (text) => page(<Box text={text} />);
  const unanswered = () => duringTypedTextWrite(KEY, async () => { throw new TypeError("Failed to fetch"); }, { sent: (text) => text === "A" }).catch(() => {});

  it("lets a save that fails before it starts fail at once, and counts it as unanswered", async () => {
    box("A");
    expect(() => duringTypedTextWrite(KEY, () => { throw new Error("no connection"); }, { sent: (text) => text === "A" })).toThrow("no connection");
    expect(await comesBack()).toBeUndefined();
  });

  it("takes the same words typed after a sign-in for new ones", async () => {
    box("A");
    await unanswered();
    expect(await comesBack()).toBeUndefined();
    expect(await comesBack()).toBe("A");
  });

  it("takes the same words typed after a save that went through for new ones", async () => {
    box("A");
    await unanswered();
    await duringTypedTextWrite(KEY, async () => "saved", { sent: (text) => text === "A" });
    expect(await comesBack()).toBe("A");
  });

  it("forgets everything when the page opens for another organization, whatever it shows", async () => {
    await duringStepUpSignIn(async () => carryTypedText({ owner: OWNER, nextUserId: OWNER.userId, others: [["case-note:c1", "A"]] }));
    keepTypedTextOnlyFor({ ...OWNER, organizationId: "org-2" });
    expect(takeTypedText("case-note:c1", OWNER)).toBeUndefined();
  });
});

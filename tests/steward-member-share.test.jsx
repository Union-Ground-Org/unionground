import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { caseDeskPracticeApi, caseDeskPracticeWrites } from "../src/lib/caseDeskApi.js";
import { loadLanguage, t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { agreedNoteOutline, latestAgreedNote, STEWARD_MEETING_GUIDE } from "../src/lib/stewardMeetingGuide.js";
import { fillShareWords, memberShareMessage, memberShareParts, STEWARD_MEMBER_SHARE } from "../src/lib/stewardMemberShare.js";
import { loadStewardMessageRecipients, sendStewardMessage, StewardMessageNotSent } from "../src/lib/stewardMessages.js";
import { StewardCaseDialog } from "../src/views/StewardView.jsx";

// #14158: the Steward prepares on the case, writes
// down what was agreed, and sends the member only the parts they choose.
const retaliation = { title: "If you are punished for speaking up", description: "This guide is not legal advice.", steps: ["Write down what happened"] };
const agreedBody = `${agreedNoteOutline("en")}\nThe shift moves back on Monday.`;
const item = {
  id: "case-1", reference: "GR-1", title: "Overtime", memberName: "Lena Ortiz", step: "Step 1", caseType: "Pay", status: "active", articles: "Article 12", deadline: "2999-02-01", timeZone: "America/New_York",
  nextDeadline: { kind: "step", label: "Step 2", dueOn: "2999-01-08", missed: false, timeZone: "America/New_York" },
  updates: [
    { id: "n1", body: "PRIVATE-LOOKING NOTE about strategy", createdAt: "2026-12-20T15:00:00Z", mentions: [] },
    { id: "n2", body: agreedBody, createdAt: "2026-12-22T15:00:00Z", mentions: [] },
  ], updatesTotal: 2,
};
const recipient = { id: "member-1", name: "Lena O.", initials: "LO", named: true };

function deskApi(overrides = {}) {
  return {
    listStewardMessageRecipients: vi.fn(async () => [recipient]),
    sendStewardMessage: vi.fn(async () => ({ via: "steward", conversationId: "c1", messageId: "m1" })),
    addStewardCaseNote: vi.fn(async () => ({ id: "n3" })),
    loadCaseFiles: vi.fn(async () => [{ id: "f1", filename: "warning.pdf", sizeBytes: 2048, uploadedBy: "steward-1" }]),
    canWriteCaseFiles: vi.fn(async () => false),
    ...overrides,
  };
}
async function open(api, { lang = "en", row = item, guide = retaliation, ...more } = {}) {
  render(<LanguageProvider lang={lang}><StewardCaseDialog item={row} actorId="steward-1" api={api} onNotice={vi.fn()} onClose={vi.fn()} retaliationGuide={guide} {...more} /></LanguageProvider>);
  await act(async () => {});
  return within(screen.getByRole("region", { name: STEWARD_MEETING_GUIDE[lang].title }));
}
const say = (lang, key) => fillShareWords(STEWARD_MEMBER_SHARE[lang][key], { name: recipient.name });
const part = (region, lang, key, date = "") => region.getByRole("checkbox", { name: fillShareWords(STEWARD_MEMBER_SHARE[lang].parts[key], { date }) });

beforeAll(async () => { await loadLanguage("es"); });

describe("what the case holds before the meeting", () => {
  it.each(["en", "es"])("lists notes, documents and the deadline, and what is missing (%s)", async (lang) => {
    const words = STEWARD_MEETING_GUIDE[lang];
    const region = await open(deskApi(), { lang });
    const fact = (label) => region.getByText(label, { selector: "dt" }).nextElementSibling;
    expect(fact(words.notes)).toHaveTextContent(/^2 .*22.*2026/);
    await waitFor(() => expect(fact(words.documents)).toHaveTextContent("warning.pdf"));
    // This edition keeps no contract library, so the guide names no articles.
    expect(region.queryByText(words.articles)).toBeNull();
    expect(fact(words.deadline)).toHaveTextContent(/2999/);
  });

  it("says what is missing, and never calls a failed read empty", async () => {
    const words = STEWARD_MEETING_GUIDE.en;
    const bare = { ...item, articles: "", deadline: null, nextDeadline: null, updates: [], updatesTotal: 0 };
    const region = await open(deskApi({ loadCaseFiles: vi.fn(async () => []) }), { row: bare });
    await waitFor(() => expect(region.getByText(words.documentsNone)).toBeVisible());
    for (const text of [words.notesNone, words.noDeadline]) expect(region.getByText(text)).toBeVisible();
  });

  it("says a failed documents read apart from none", async () => {
    const region = await open(deskApi({ loadCaseFiles: vi.fn(async () => { throw new Error("offline"); }) }));
    await waitFor(() => expect(region.getByText(STEWARD_MEETING_GUIDE.en.documentsUnread)).toBeVisible());
    expect(region.queryByText(STEWARD_MEETING_GUIDE.en.documentsNone)).toBeNull();
  });
});

describe("what was agreed", () => {
  it.each(["en", "es"])("puts the outline in the case's own note box once, under what is typed (%s)", async (lang) => {
    const api = deskApi();
    const region = await open(api, { lang });
    const box = screen.getByRole("textbox", { name: translate(lang, "caseNotes.stewardBody") });
    fireEvent.change(box, { target: { value: "Called on Monday." } });
    const start = region.getByRole("button", { name: STEWARD_MEETING_GUIDE[lang].afterStart });
    fireEvent.click(start);
    expect(box).toHaveValue(`Called on Monday.\n\n${agreedNoteOutline(lang)}`);
    expect(box).toHaveFocus();
    fireEvent.click(start);
    expect(box).toHaveValue(`Called on Monday.\n\n${agreedNoteOutline(lang)}`);
    expect(api.addStewardCaseNote).not.toHaveBeenCalled();
  });

  it("keeps a draft that leaves no room, and says so", async () => {
    const region = await open(deskApi());
    const box = screen.getByRole("textbox", { name: translate("en", "caseNotes.stewardBody") });
    fireEvent.change(box, { target: { value: "x".repeat(3990) } });
    fireEvent.click(region.getByRole("button", { name: STEWARD_MEETING_GUIDE.en.afterStart }));
    expect(box.value).toBe("x".repeat(3990));
    expect(screen.getByText(translate("en", "casework.noteTemplate.tooLong", { max: 4000 }))).toBeVisible();
  });

  it("finds the newest saved note with the outline, in either language, from the outline on", () => {
    const es = { body: `Hablamos antes.\n\n${agreedNoteOutline("es")}\nListo.`, createdAt: "2026-12-23T00:00:00Z" };
    expect(latestAgreedNote([item.updates[0], item.updates[1], es])).toEqual({ body: `${agreedNoteOutline("es")}\nListo.`, createdAt: es.createdAt });
    expect(latestAgreedNote([item.updates[1]]).body).toBe(agreedBody);
    expect(latestAgreedNote([item.updates[0], { body: null }])).toBeNull();
    expect(latestAgreedNote(null)).toBeNull();
  });
});

describe("sharing with the member", () => {
  it("chooses nothing for the Steward, and sends exactly the preview", async () => {
    const api = deskApi();
    const region = await open(api);
    expect(region.getByText(STEWARD_MEETING_GUIDE.en.introShare)).toBeVisible();
    fireEvent.click(region.getByRole("button", { name: say("en", "open") }));
    for (const box of region.getAllByRole("checkbox")) expect(box).not.toBeChecked();
    const preview = region.getByRole("group", { name: say("en", "preview") });
    expect(preview).toHaveTextContent(STEWARD_MEMBER_SHARE.en.previewEmpty);
    // Nothing chosen: a press says why and sends nothing.
    fireEvent.click(region.getByRole("button", { name: say("en", "send") }));
    expect(api.sendStewardMessage).not.toHaveBeenCalled();

    fireEvent.click(part(region, "en", "next"));
    expect(region.queryByRole("checkbox", { name: STEWARD_MEMBER_SHARE.en.parts.clause })).toBeNull();
    fireEvent.click(part(region, "en", "member"));
    const shown = preview.querySelector("p").textContent;
    expect(shown).toContain("About your issue GR-1");
    expect(shown).toContain(STEWARD_MEMBER_SHARE.en.message.memberItems[0]);
    expect(shown).not.toContain("Article 12");
    expect(shown).toContain("Where your issue is now: Step 1");
    expect(shown).toContain("Next deadline: Jan 8, 2999 (Step 2)");
    expect(shown).not.toContain("PRIVATE-LOOKING");
    expect(shown).not.toContain("What I plan to ask");
    await act(async () => { fireEvent.click(region.getByRole("button", { name: say("en", "send") })); });
    expect(api.sendStewardMessage).toHaveBeenCalledTimes(1);
    expect(api.sendStewardMessage).toHaveBeenCalledWith({ purpose: "member_share", caseId: "case-1", recipientId: "member-1", body: shown, operationId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(region.getByRole("status")).toHaveTextContent(say("en", "sent"));
    expect(region.getByText((_, node) => node.className === "member-share__message")).toHaveTextContent(STEWARD_MEMBER_SHARE.en.message.memberItems[0]);
  });

  it("offers what was agreed from its own case note only, and asks for the note where there is none", async () => {
    const region = await open(deskApi());
    fireEvent.click(region.getByRole("button", { name: say("en", "open") }));
    fireEvent.click(part(region, "en", "agreed", "Dec 22, 2026"));
    expect(region.getByRole("group", { name: say("en", "preview") }).querySelector("p").textContent).toContain(agreedBody);
    expect(region.queryByText(STEWARD_MEMBER_SHARE.en.agreedFirst)).toBeNull();
  });

  it("offers a saved note whose outline went under typed words, without those words", async () => {
    const saved = { id: "n4", body: `Private thought first.\n\n${agreedBody}`, createdAt: "2026-12-23T15:00:00Z", mentions: [] };
    const region = await open(deskApi(), { row: { ...item, updates: [saved], updatesTotal: 1 } });
    fireEvent.click(region.getByRole("button", { name: say("en", "open") }));
    fireEvent.click(part(region, "en", "agreed", "Dec 23, 2026"));
    const message = region.getByRole("group", { name: say("en", "preview") }).querySelector("p").textContent;
    expect(message).toContain(agreedBody);
    expect(message).not.toContain("Private thought");
  });

  it("never puts a stored step key in the message: the procedure's own label, or no step", async () => {
    const row = { ...item, step: "step_2_appeal" };
    const steps = [{ key: "step_2_appeal", label: "Step 2 — Department head" }];
    const region = await open(deskApi({ getCaseProcedure: vi.fn(async () => ({ steps })) }), { row });
    fireEvent.click(region.getByRole("button", { name: say("en", "open") }));
    fireEvent.click(part(region, "en", "next"));
    const message = () => region.getByRole("group", { name: say("en", "preview") }).querySelector("p").textContent;
    expect(message()).toContain("Where your issue is now: Step 2 — Department head");
    await act(async () => { fireEvent.click(region.getByRole("radio", { name: "Español" })); });
    expect(message()).toContain(`ahora: ${translate("es", "coordinator.stepNamed.step2DepartmentHead")}`);
    cleanup();
    const failed = await open(deskApi({ getCaseProcedure: vi.fn(async () => { throw new Error("offline"); }) }), { row });
    fireEvent.click(failed.getByRole("button", { name: say("en", "open") }));
    fireEvent.click(part(failed, "en", "next"));
    const text = failed.getByRole("group", { name: say("en", "preview") }).querySelector("p").textContent;
    expect(text).toContain("Next deadline: Jan 8, 2999 (Step 2)");
    expect(text).not.toMatch(/step_2_appeal|Where your issue is now/);
  });

  it.each([
    ["with a date of its own", { nextDeadline: { kind: "case", dueOn: "2999-02-01" }, stepDeadlinesUnread: true }, false],
    ["with none", { deadline: null, nextDeadline: null, stepDeadlinesUnread: true }, false],
    ["read", {}, true],
  ])("never tells the member a deadline when the step deadlines were not read (%s)", async (_, change, known) => {
    const region = await open(deskApi(), { row: { ...item, ...change } });
    expect(region.queryByText(STEWARD_MEETING_GUIDE.en.deadlineUnread) === null).toBe(known);
    // The case facts above the guide say the same, and keep the case's own date.
    const fact = screen.getByText(translate("en", "steward.caseDeadlineLabel"), { selector: "dt" }).nextElementSibling;
    const warning = change.deadline === null ? translate("en", "steward.caseDeadlineUnreadable") : STEWARD_MEETING_GUIDE.en.deadlineUnread;
    expect(fact.textContent.includes(warning)).toBe(!known);
    if (!known) expect(fact).not.toHaveTextContent(translate("en", "steward.caseNoOpenDeadline"));
    if (!known && change.deadline !== null) expect(fact).toHaveTextContent("Feb 1, 2999");
    fireEvent.click(region.getByRole("button", { name: say("en", "open") }));
    fireEvent.click(part(region, "en", "next"));
    const message = region.getByRole("group", { name: say("en", "preview") }).querySelector("p").textContent;
    expect(message).toContain("Where your issue is now: Step 1");
    expect(message.includes("Next deadline: Jan 8, 2999 (Step 2)")).toBe(known);
    if (!known) expect(message).not.toMatch(/deadline|2999/i);
  });

  it("sends a message whose answer was lost again as it was, though the case has changed", async () => {
    const send = vi.fn().mockRejectedValueOnce(new StewardMessageNotSent("unconfirmed")).mockResolvedValue({ messageId: "m1" });
    const api = deskApi({ sendStewardMessage: send });
    const view = (row) => <LanguageProvider lang="en"><StewardCaseDialog item={row} actorId="steward-1" api={api} onNotice={vi.fn()} onClose={vi.fn()} retaliationGuide={retaliation} /></LanguageProvider>;
    const { rerender } = render(view(item));
    await act(async () => {});
    const region = within(screen.getByRole("region", { name: STEWARD_MEETING_GUIDE.en.title }));
    fireEvent.click(region.getByRole("button", { name: say("en", "open") }));
    fireEvent.click(part(region, "en", "next"));
    await act(async () => { fireEvent.click(region.getByRole("button", { name: say("en", "send") })); });
    rerender(view({ ...item, step: "Step 3" }));
    await act(async () => {});
    expect(region.queryAllByRole("checkbox")).toEqual([]);
    expect(region.getByRole("group", { name: say("en", "preview") })).toHaveTextContent("Where your issue is now: Step 1");
    await act(async () => { fireEvent.click(region.getByRole("button", { name: STEWARD_MEMBER_SHARE.en.again })); });
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    expect(region.getByRole("status")).toHaveTextContent(say("en", "sent"));
  });

  it("keeps the doubt about a first try beside the refusal of the second", async () => {
    const send = vi.fn().mockRejectedValueOnce(new StewardMessageNotSent("unconfirmed")).mockRejectedValueOnce(new StewardMessageNotSent("stepUp"));
    const region = await open(deskApi({ sendStewardMessage: send }));
    fireEvent.click(region.getByRole("button", { name: say("en", "open") }));
    fireEvent.click(part(region, "en", "member"));
    await act(async () => { fireEvent.click(region.getByRole("button", { name: say("en", "send") })); });
    await act(async () => { fireEvent.click(region.getByRole("button", { name: STEWARD_MEMBER_SHARE.en.again })); });
    expect(region.getAllByRole("alert").map((row) => row.textContent)).toEqual([say("en", "unconfirmed"), say("en", "stepUp")]);
    fireEvent.click(region.getByRole("button", { name: STEWARD_MEMBER_SHARE.en.closeUnconfirmed }));
    expect(region.getByRole("button", { name: say("en", "open") })).toHaveFocus();
  });

  it("does not ask for a note that may be older than the notes read here", async () => {
    const region = await open(deskApi(), { row: { ...item, updates: [item.updates[0]], updatesTotal: 24 } });
    fireEvent.click(region.getByRole("button", { name: say("en", "open") }));
    expect(region.getByText(fillShareWords(STEWARD_MEMBER_SHARE.en.agreedOlder, { shown: 1, all: 24 }))).toBeVisible();
    expect(region.queryByText(STEWARD_MEMBER_SHARE.en.agreedFirst)).toBeNull();
  });

  it("says that unread notes are unread, and that one long note is too long", async () => {
    const unread = await open(deskApi(), { updatesUnavailable: true });
    fireEvent.click(unread.getByRole("button", { name: say("en", "open") }));
    expect(unread.getByText(STEWARD_MEMBER_SHARE.en.agreedUnread)).toBeVisible();
    expect(unread.queryByText(STEWARD_MEMBER_SHARE.en.agreedFirst)).toBeNull();
    cleanup();
    const long = { id: "n5", body: `${agreedNoteOutline("en")}\n${"x".repeat(3840)}`, createdAt: "2026-12-23T15:00:00Z", mentions: [] };
    const region = await open(deskApi(), { row: { ...item, updates: [long], updatesTotal: 1 } });
    fireEvent.click(region.getByRole("button", { name: say("en", "open") }));
    fireEvent.click(part(region, "en", "agreed", "Dec 23, 2026"));
    expect(region.getByText(STEWARD_MEMBER_SHARE.en.tooLongNote)).toBeInTheDocument();
    fireEvent.click(part(region, "en", "member"));
    expect(region.getByText(/characters over the limit of 4000/)).toBeInTheDocument();
  });

  it("writes the message in the language chosen, step and deadline too", async () => {
    const region = await open(deskApi());
    fireEvent.click(region.getByRole("button", { name: say("en", "open") }));
    fireEvent.click(part(region, "en", "next"));
    fireEvent.click(part(region, "en", "member"));
    await act(async () => { fireEvent.click(region.getByRole("radio", { name: "Español" })); });
    const message = region.getByRole("group", { name: say("en", "preview") }).querySelector("p");
    expect(message).toHaveAttribute("lang", "es");
    expect(message.textContent).toContain("En qué paso está tu asunto ahora: Paso 1");
    expect(message.textContent).toContain(STEWARD_MEMBER_SHARE.es.message.memberItems[0]);
    expect(message.textContent).not.toMatch(/Step|What you can do/);
  });

  it("keeps the choice after a lost answer and sends the same operation again, a new one after a change", async () => {
    const send = vi.fn().mockRejectedValueOnce(new StewardMessageNotSent("unconfirmed")).mockResolvedValue({ messageId: "m1" });
    const region = await open(deskApi({ sendStewardMessage: send }));
    fireEvent.click(region.getByRole("button", { name: say("en", "open") }));
    fireEvent.click(part(region, "en", "questions"));
    await act(async () => { fireEvent.click(region.getByRole("button", { name: say("en", "send") })); });
    expect(region.getByRole("alert")).toHaveTextContent(say("en", "unconfirmed"));
    await act(async () => { fireEvent.click(region.getByRole("button", { name: STEWARD_MEMBER_SHARE.en.again })); });
    expect(send.mock.calls[1][0].operationId).toBe(send.mock.calls[0][0].operationId);
    await act(async () => { fireEvent.click(region.getByRole("button", { name: STEWARD_MEMBER_SHARE.en.another })); });
    for (const box of region.getAllByRole("checkbox")) expect(box).not.toBeChecked();
    fireEvent.click(part(region, "en", "questions"));
    await act(async () => { fireEvent.click(region.getByRole("button", { name: say("en", "send") })); });
    expect(send.mock.calls[2][0].operationId).not.toBe(send.mock.calls[0][0].operationId);
  });

  it.each([["recipient", "refused"], ["limit", "limit"], ["stepUp", "stepUp"], ["practice", "practice"]])("says nothing was sent when it is refused (%s)", async (reason, line) => {
    const region = await open(deskApi({ sendStewardMessage: vi.fn(async () => { throw new StewardMessageNotSent(reason); }) }));
    fireEvent.click(region.getByRole("button", { name: say("en", "open") }));
    fireEvent.click(part(region, "en", "member"));
    await act(async () => { fireEvent.click(region.getByRole("button", { name: say("en", "send") })); });
    expect(region.getByRole("alert")).toHaveTextContent(say("en", line));
    expect(part(region, "en", "member")).toBeChecked();
  });

  it("shows the guide as before while the server does not have the routine", async () => {
    const region = await open(deskApi({ listStewardMessageRecipients: vi.fn(async () => null) }));
    expect(region.getByText(STEWARD_MEETING_GUIDE.en.intro)).toBeVisible();
    expect(region.queryByRole("button", { name: /Share|Try again/ })).toBeNull();
    expect(region.queryByRole("status")).toBeNull();
  });

  it("says nobody can receive it, and offers Try again only after a failed read", async () => {
    const list = vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce([]);
    // The case window asks for Ask for help too; only the sharing read is this test's.
    const region = await open(deskApi({ listStewardMessageRecipients: async (purpose, caseId) => (purpose === "member_share" ? list(purpose, caseId) : null) }));
    expect(region.getByRole("status")).toHaveTextContent(STEWARD_MEMBER_SHARE.en.loadFailed);
    await act(async () => { fireEvent.click(region.getByRole("button", { name: STEWARD_MEMBER_SHARE.en.retry })); });
    expect(region.getByRole("status")).toHaveTextContent(STEWARD_MEMBER_SHARE.en.nobody);
    expect(region.queryByRole("button", { name: STEWARD_MEMBER_SHARE.en.retry })).toBeNull();
  });

  it("keeps a shared demo visitor's message on the page", async () => {
    const sent = vi.fn();
    for (const practice of [caseDeskPracticeWrites, caseDeskPracticeApi]) {
      const api = practice(deskApi({ sendStewardMessage: sent }));
      expect(await api.listStewardMessageRecipients("member_share", "case-1")).toEqual([recipient]);
      await expect((async () => api.sendStewardMessage({}))()).rejects.toMatchObject({ hint: "shared-demo-practice-only" });
    }
    expect(sent).not.toHaveBeenCalled();
  });
});

describe("the message and its routines", () => {
  it("offers only what the case holds, and has the same parts in both languages", () => {
    expect(memberShareParts({ questions: ["Why?"] })).toEqual(["questions", "member"]);
    expect(memberShareParts({ questions: ["Why?"], articles: " ", step: "Step 1", closed: true, guide: true, agreed: "x" })).toEqual(["questions", "member", "guide", "agreed"]);
    const next = (passed) => memberShareMessage("en", ["next"], { step: "Step 1", deadline: { day: "Jan 8, 2027", passed } });
    expect(next(false)).toContain("Next deadline: Jan 8, 2027");
    expect(next(true)).toContain("The deadline on record has passed: Jan 8, 2027");
    expect(memberShareMessage("es", ["next"], { step: "Paso 1" })).toContain(STEWARD_MEMBER_SHARE.es.message.noDeadline);
    // A part that is not offered is never in the message, chosen or not.
    expect(memberShareMessage("en", ["clause"], { reference: "GR-1", articles: "" })).toBe("");
    expect(memberShareMessage("en", ["clause"], { reference: "{articles}", articles: "$& {reference}" })).toContain("Contract articles on your issue: $& {reference}");
    const shape = (words) => Object.entries(words).map(([key, value]) => [key, Array.isArray(value) ? value.length : value && typeof value === "object" ? shape(value) : typeof value]);
    expect(shape(STEWARD_MEMBER_SHARE.es)).toEqual(shape(STEWARD_MEMBER_SHARE.en));
    expect(JSON.stringify(STEWARD_MEMBER_SHARE)).not.toMatch(/Weingarten|illegal|by law|ilegal|por ley/i);
  });

  it("reads a missing routine, and a case with nothing to send, as no message here, and any other failure as one", async () => {
    const reply = (value) => ({ rpc: vi.fn(async () => value) });
    const refused = (code, fields = {}) => ({ data: null, error: { code, message: "refused", ...fields } });
    for (const value of [refused("PGRST202"), refused("42883"), refused("42501", { details: "steward_message_unavailable" })]) expect(await loadStewardMessageRecipients(reply(value), "member_share", "case-1")).toBeNull();
    await expect(loadStewardMessageRecipients(reply(refused("XX000")), "member_share", "case-1")).rejects.toMatchObject({ code: "XX000" });
    const list = reply({ data: { recipients: [{ userId: "member-1", name: " Lena O. ", initials: "LO", named: true }, { userId: null }] }, error: null });
    expect(await loadStewardMessageRecipients(list, "member_share", "case-1")).toEqual([recipient]);
    expect(list.rpc).toHaveBeenCalledWith("list_steward_message_recipients", { p_purpose: "member_share", p_case_id: "case-1" });

    const message = { purpose: "member_share", caseId: "case-1", recipientId: "member-1", body: " Hello ", operationId: "op" };
    const sent = reply({ data: { via: "steward", conversationId: "c1", messageId: "m1" }, error: null });
    expect(await sendStewardMessage(sent, message)).toEqual({ via: "steward", conversationId: "c1", messageId: "m1" });
    expect(sent.rpc).toHaveBeenCalledWith("send_steward_message", { p_purpose: "member_share", p_case_id: "case-1", p_recipient_user_id: "member-1", p_body: "Hello", p_operation_id: "op" });
    for (const [value, reason] of [
      [refused("42501", { details: "steward_message_recipient_unavailable" }), "recipient"], [refused("42501", { details: "steward_message_unavailable" }), "recipient"],
      [refused("PGRST202"), "recipient"], [refused("42501", { message: "step-up required" }), "stepUp"], [refused("42501", { hint: "shared-demo-practice-only" }), "practice"],
      [refused("22023", { details: "steward_message_contact_limit" }), "limit"], [refused("57014"), "unconfirmed"], [{ data: {}, error: null }, "unconfirmed"],
    ]) await expect(sendStewardMessage(reply(value), message)).rejects.toMatchObject({ reason });
    await expect(sendStewardMessage({ rpc: vi.fn(async () => { throw new TypeError("network"); }) }, message)).rejects.toMatchObject({ reason: "unconfirmed" });
    await expect(sendStewardMessage(sent, { ...message, body: " " })).rejects.toMatchObject({ reason: "words" });
    await expect(sendStewardMessage(sent, { ...message, operationId: "" })).rejects.toThrow(TypeError);
  });
});

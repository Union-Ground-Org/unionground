// The second group of forms on the keeper of typed text (src/lib/keptDrafts.jsx):
// workplace issues, the official Q&A reply, the officer notice with the post
// that waits for confirmation, and the ballot editor.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OfficerNoticeDesk } from "../src/features/notices/OfficerNoticeDesk.jsx";
import { OfficerQaQueue } from "../src/features/qa/OfficerQaQueue.jsx";
import { WorkplaceIssuesPage } from "../src/features/workplaceIssues/WorkplaceIssuesPage.jsx";
import { KeptDraftsProvider, useKeeper, useKeptDraft, useLeaveForms } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildQaActor } from "../src/lib/mi1QaWiring.js";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { CampaignsView } from "../src/views/CampaignsView.jsx";

afterEach(() => { cleanup(); told.mockClear(); vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); window.history.replaceState({}, "", "/"); });
const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
const question = () => screen.queryByRole("dialog", { name: /^Discard unsaved changes to / });
const answer = name => fireEvent.click(within(question()).getByRole("button", { name }));
const told = vi.fn();
function App({ scope = "one", lang = "en", children }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper} onNotice={told}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const away = (scope, lang = "en") => <App scope={scope} lang={lang}><p>Messages</p></App>;
const scopeChange = () => { let allowed; act(() => { allowed = allowWorkspaceNavigation("/m/x", { scopeChange: true, retry: () => {} }); }); return allowed; };
const type = (field, value) => fireEvent.change(field, { target: { value } });
const lost = () => Object.assign(new Error("TypeError: Failed to fetch"), { code: "" });

describe("Workplace issues", () => {
  const issue = (more = {}) => ({ id: "i1", chapterId: "ch-1", title: "Broken ladder", worksiteUnitId: "u1", worksiteName: "North plant", worksiteOther: null, raisedOn: "2026-12-18", status: "open",
    closingNote: null, membersCount: 1, members: [{ userId: "m1", name: "Rae Member" }], revision: 3, description: "The rung is cracked.", history: [], ...more });
  const setup = (more = {}) => {
    const api = {
      list: vi.fn(async () => ({ canWrite: true, counts: { open: 1, in_progress: 0, closed: 0 }, worksites: [{ id: "u1", name: "North plant", kind: "worksite" }], issues: [issue()], nextBefore: null })),
      get: vi.fn(async () => issue()), save: vi.fn(async input => issue({ id: "i2", title: input.fields.title })),
      setStatus: vi.fn(async () => issue({ status: "closed" })), addUpdate: vi.fn(async () => issue({ revision: 4 })),
      convertToTask: vi.fn(async () => issue({ taskId: "t1" })), ...more,
    };
    return { api, page: (scope, lang = "en") => <App scope={scope} lang={lang}><WorkplaceIssuesPage key={scope} api={api} chapterId="ch-1" initialView={{ status: "", worksite: "", issueId: "" }} /></App> };
  };
  const side = async () => within(await waitFor(() => { const node = document.querySelector(".workplace-issues__side form"); if (!node) throw new Error("no form"); return node; }));
  const title = async () => (await side()).getByRole("textbox", { name: /^Title/ });
  const write = async () => {
    type(await title(), "No heat in the depot");
    type((await side()).getByRole("textbox", { name: /What is happening/ }), "Two nights below freezing.");
    type((await side()).getByRole("combobox"), "u1");
  };
  const openIssue = async () => { fireEvent.click(await screen.findByRole("button", { name: /Broken ladder/ })); return screen.findByRole("button", { name: "Edit" }); };

  it("brings a new issue back, asks before a change of scope and is empty in the next", async () => {
    const { page } = setup();
    const { rerender } = render(page());
    await write();
    rerender(away());
    expect(scopeChange()).toBe(false);
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “No heat in the depot”?");
    answer("Cancel");
    rerender(page());
    expect(await title()).toHaveValue("No heat in the depot");
    expect((await side()).getByRole("textbox", { name: /What is happening/ })).toHaveValue("Two nights below freezing.");
    rerender(page("two"));
    expect(await title()).toHaveValue("");
  });

  it("sends the same request again after an answer that never came, and starts empty once it is logged", async () => {
    const save = vi.fn().mockRejectedValueOnce(lost()).mockImplementation(async () => issue({ id: "i2" }));
    const { page } = setup({ save });
    const { rerender } = render(page());
    await write();
    fireEvent.submit((await title()).closest("form"));
    await (await side()).findByRole("button", { name: /Check again/ });
    rerender(away());
    rerender(page());
    fireEvent.click(await (await side()).findByRole("button", { name: /Check again/ }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][0].requestKey).toBe(save.mock.calls[0][0].requestKey);
    await waitFor(async () => expect(await title()).toHaveValue(""));
    rerender(away());
    expect(scopeChange()).toBe(true);
  });

  it("keeps the request key when the answer was lost after the committee member left", async () => {
    const sent = later();
    const save = vi.fn().mockImplementationOnce(() => sent.promise).mockImplementation(async () => issue({ id: "i2" }));
    const { page } = setup({ save });
    const { rerender } = render(page());
    await write();
    fireEvent.submit((await title()).closest("form"));
    rerender(away());
    await act(async () => { sent.fail(lost()); });
    rerender(page());
    expect(await title()).toHaveValue("No heat in the depot");
    fireEvent.submit((await title()).closest("form"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][0].requestKey).toBe(save.mock.calls[0][0].requestKey);
  });

  it("forgets an issue logged while the committee member was away", async () => {
    const sent = later();
    const { page } = setup({ save: () => sent.promise });
    const { rerender } = render(page());
    await write();
    fireEvent.submit((await title()).closest("form"));
    rerender(away());
    await act(async () => { sent.done(issue({ id: "i2" })); });
    rerender(page());
    expect(await title()).toHaveValue("");
  });

  it("opens the issue again with an edit left behind; Cancel asks, a saved edit does not come back", async () => {
    const { api, page } = setup({ save: vi.fn(async () => issue({ title: "Broken ladder in bay 3", revision: 4 })) });
    const { rerender } = render(page());
    fireEvent.click(await openIssue());
    const edit = () => within(document.querySelector(".workplace-issue-detail form"));
    fireEvent.click(edit().getByRole("button", { name: "Cancel" }));
    expect(question()).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    type(edit().getByRole("textbox", { name: /^Title/ }), "Broken ladder in bay 3");
    rerender(away());
    rerender(page());
    await waitFor(() => expect(edit().getByRole("textbox", { name: /^Title/ })).toHaveValue("Broken ladder in bay 3"));
    fireEvent.click(edit().getByRole("button", { name: "Cancel" }));
    expect(question()).not.toBeNull();
    answer("Cancel");
    fireEvent.submit(document.querySelector(".workplace-issue-detail form"));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    await screen.findByRole("button", { name: "Edit" });
    rerender(away());
    expect(scopeChange()).toBe(true);
  });

  it("brings an update back with its request key, and a closing note and a task title too", async () => {
    const addUpdate = vi.fn().mockRejectedValueOnce(lost()).mockImplementation(async () => issue({ revision: 4 }));
    const { page } = setup({ addUpdate });
    const { rerender } = render(page());
    await openIssue();
    const update = () => screen.findByRole("textbox", { name: /update/i });
    type(await update(), "Called the plant manager.");
    fireEvent.submit((await update()).closest("form"));
    await waitFor(() => expect(addUpdate).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: /^Close/ }));
    await act(async () => {});
    rerender(away());
    rerender(page());
    expect(await update()).toHaveValue("Called the plant manager.");
    fireEvent.submit((await update()).closest("form"));
    await waitFor(() => expect(addUpdate).toHaveBeenCalledTimes(2));
    expect(addUpdate.mock.calls[1][0].requestKey).toBe(addUpdate.mock.calls[0][0].requestKey);
    await waitFor(async () => expect(await update()).toHaveValue(""));
  });

  // The server answers a used key with what it stored first, as if the new words were stored.
  const lostWhileAway = async (rerender, page, answer) => {
    rerender(away());
    await act(async () => { answer.fail(lost()); });
    rerender(page());
  };
  it("sends an issue changed after a lost answer under a new key, and an unchanged one under its own", async () => {
    const [first, second] = [later(), later()];
    const save = vi.fn().mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise).mockImplementation(async () => issue({ id: "i2" }));
    const { page } = setup({ save });
    const { rerender } = render(page());
    await write();
    fireEvent.submit((await title()).closest("form"));
    await lostWhileAway(rerender, page, first);
    type((await side()).getByRole("textbox", { name: /What is happening/ }), "Three nights now.");
    fireEvent.submit((await title()).closest("form"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][0].requestKey).not.toBe(save.mock.calls[0][0].requestKey);
    await lostWhileAway(rerender, page, second);
    fireEvent.submit((await title()).closest("form"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    expect(save.mock.calls[2][0].requestKey).toBe(save.mock.calls[1][0].requestKey);
  });
  it("sends a note changed after a lost answer under a new key", async () => {
    const addUpdate = vi.fn().mockRejectedValueOnce(lost()).mockImplementation(async () => issue({ revision: 4 }));
    const { page } = setup({ addUpdate });
    const { rerender } = render(page());
    await openIssue();
    const update = () => screen.findByRole("textbox", { name: /update/i });
    type(await update(), "Called the plant manager.");
    fireEvent.submit((await update()).closest("form"));
    await screen.findByRole("button", { name: /Check again/ });
    rerender(away());
    rerender(page());
    type(await update(), "Called the plant manager. She calls back on Monday.");
    fireEvent.submit((await update()).closest("form"));
    await waitFor(() => expect(addUpdate).toHaveBeenCalledTimes(2));
    expect(addUpdate.mock.calls[1][0].requestKey).not.toBe(addUpdate.mock.calls[0][0].requestKey);
  });
  it("makes a task changed after a lost answer under a new key, and an unchanged one under its own", async () => {
    const convertToTask = vi.fn(async () => { throw lost(); });
    const { page } = setup({ convertToTask });
    const { rerender } = render(page());
    await openIssue();
    fireEvent.click(screen.getByRole("button", { name: /task/i }));
    const name = () => screen.findByDisplayValue(/ladder|rung/);
    const send = async count => { fireEvent.submit((await name()).closest("form")); await waitFor(() => expect(convertToTask).toHaveBeenCalledTimes(count)); await act(async () => {}); };
    type(await name(), "Fix the ladder");
    await send(1);
    rerender(away());
    rerender(page());
    await send(2);
    rerender(away());
    rerender(page());
    type(await name(), "Replace the rung");
    await send(3);
    const keys = convertToTask.mock.calls.map(([input]) => input.requestKey);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });
  it("makes a case changed after a lost answer under a new key", async () => {
    const convertToCase = vi.fn(async () => { throw lost(); });
    const { page } = setup({ convertToCase });
    const { rerender } = render(page());
    await openIssue();
    fireEvent.click(screen.getByRole("button", { name: "Turn into a worker's issue" }));
    const name = () => screen.findByDisplayValue(/ladder/);
    const send = async count => { fireEvent.submit((await name()).closest("form")); await waitFor(() => expect(convertToCase).toHaveBeenCalledTimes(count)); await act(async () => {}); };
    type(await name(), "Broken ladder, bay 3");
    type(screen.getByLabelText(/Issue type/i), "Safety");
    await send(1);
    rerender(away());
    rerender(page());
    type(await name(), "Broken ladder, bay 4");
    await send(2);
    expect(convertToCase.mock.calls[1][0].requestKey).not.toBe(convertToCase.mock.calls[0][0].requestKey);
  });
  it.each([
    ["is gone when the close it was sent with had landed", "Fixed on Friday.", ""],
    ["moves to the update when somebody else closed the issue", "The plant replaced it.", "Fixed on Friday."],
  ])("a closing note %s", async (_name, closingNote, update) => {
    const sent = later();
    let now = issue();
    const { page } = setup({ get: async () => now, setStatus: () => sent.promise });
    const { rerender } = render(page());
    await openIssue();
    fireEvent.click(screen.getByRole("button", { name: /^Close/ }));
    type(await screen.findByRole("textbox", { name: /closing note/i }), "Fixed on Friday.");
    fireEvent.submit(screen.getByRole("textbox", { name: /closing note/i }).closest("form"));
    rerender(away());
    now = issue({ status: "closed", closingNote });
    await act(async () => { sent.fail(lost()); });
    rerender(page());
    expect(await screen.findByText(closingNote)).toBeVisible();
    await waitFor(() => expect(screen.getByRole("textbox", { name: /update/i })).toHaveValue(update));
    rerender(away());
    expect(scopeChange()).toBe(update === "");
  });
  it.each([
    ["en", /^Close/, /closing note/i, /update/i, /This issue was closed meanwhile\. Your unsaved closing note was moved here\./, /This update is 5 characters over the 2000-character limit\. Shorten it before adding it\./],
    ["es", /^Cerrar/, /nota de cierre/i, /actualizaci[oó]n/i, /Este asunto se cerró mientras tanto\. Tu nota de cierre sin guardar se movió aquí\./, /Esta actualización excede en 5 caracteres el límite de 2000 caracteres\. Acórtala antes de agregarla\./],
  ])("explains why a moved closing note over the update limit cannot be sent yet (%s)", async (lang, closeBtn, closingBox, updateBox, movedLine, overLine) => {
    const sent = later();
    const addUpdate = vi.fn(async () => issue({ status: "closed", closingNote: "Closed by someone else.", revision: 4 }));
    let now = issue();
    const { page } = setup({ get: async () => now, setStatus: () => sent.promise, addUpdate });
    const { rerender } = render(page(undefined, lang));
    fireEvent.click(await screen.findByRole("button", { name: /Broken ladder/ }));
    await screen.findByRole("textbox", { name: updateBox });
    const existingUpdate = "A".repeat(1200);
    const unsavedClosing = "B".repeat(804);
    type(screen.getByRole("textbox", { name: updateBox }), existingUpdate);
    fireEvent.click(screen.getByRole("button", { name: closeBtn }));
    type(await screen.findByRole("textbox", { name: closingBox }), unsavedClosing);
    fireEvent.submit(screen.getByRole("textbox", { name: closingBox }).closest("form"));
    rerender(away(undefined, lang));
    now = issue({ status: "closed", closingNote: "Closed by someone else." });
    await act(async () => { sent.fail(lost()); });
    rerender(page(undefined, lang));
    expect(await screen.findByText("Closed by someone else.")).toBeVisible();
    const expectedCombined = `${existingUpdate}\n${unsavedClosing}`;
    await waitFor(() => expect(screen.getByRole("textbox", { name: updateBox })).toHaveValue(expectedCombined));
    expect(screen.getByText(movedLine)).toBeVisible();
    // The line stays with the words, also after the page was left.
    rerender(away(undefined, lang));
    rerender(page(undefined, lang));
    expect(await screen.findByText(movedLine)).toBeVisible();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(overLine);
    expect(screen.getByRole("textbox", { name: updateBox })).toHaveAttribute("aria-invalid", "true");
    fireEvent.submit(screen.getByRole("textbox", { name: updateBox }).closest("form"));
    expect(addUpdate).not.toHaveBeenCalled();
    type(screen.getByRole("textbox", { name: updateBox }), "Shortened update.");
    expect(screen.queryByText(overLine)).toBeNull();
    fireEvent.submit(screen.getByRole("textbox", { name: updateBox }).closest("form"));
    await waitFor(() => expect(addUpdate).toHaveBeenCalledTimes(1));
  });
  it("counts Unicode code points when checking the update limit", async () => {
    const addUpdate = vi.fn(async () => issue({ revision: 4 }));
    const { page } = setup({ addUpdate });
    render(page());
    await openIssue();
    const updateBox = await screen.findByRole("textbox", { name: /update/i });
    // 2000 code points (1999 ASCII + 1 astral emoji = 2001 UTF-16 units) stays within the 2000-character limit.
    type(updateBox, `${"A".repeat(1999)}🚨`);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.submit(updateBox.closest("form"));
    await waitFor(() => expect(addUpdate).toHaveBeenCalledTimes(1));
  });
});

describe("the official reply in the Q&A queue", () => {
  const actor = buildQaActor({ userId: "s", organizationId: "o", chapterId: "c", organizationRoles: ["steward"], mfaSatisfied: true, selectedHat: "steward" });
  const questions = ["Who confirms the date?", "Is overtime paid?"].map((text, i) => ({ id: `q${i}`, title: text, body: "Please say.", organizationId: "o", chapterId: "c", status: "open", authorDisplayName: "Test member" }));
  const page = onReply => <App><OfficerQaQueue lang="en" actor={actor} questions={questions} onReply={onReply} /></App>;
  const boxes = () => screen.getAllByRole("textbox", { name: "Post official reply" });
  it("keeps a reply for its own question over a menu press and a failed send, and forgets a sent one", async () => {
    const reply = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const { rerender } = render(page(reply));
    type(boxes()[1], "Overtime is paid after eight hours.");
    fireEvent.submit(boxes()[1].closest("form"));
    await waitFor(() => expect(reply).toHaveBeenCalledTimes(1));
    await act(async () => {});
    rerender(away());
    expect(scopeChange()).toBe(false);
    expect(question()).toHaveAccessibleName("Discard unsaved changes to your reply to “Is overtime paid?”?");
    answer("Cancel");
    rerender(page(reply));
    expect(boxes().map(node => node.value)).toEqual(["", "Overtime is paid after eight hours."]);
    fireEvent.submit(boxes()[1].closest("form"));
    rerender(away());
    await act(async () => {});
    rerender(page(reply));
    expect(boxes().map(node => node.value)).toEqual(["", ""]);
  });
});

describe("the officer notice", () => {
  const AUDIENCE = { value: "chapter", kind: "chapter", chapterId: "a", name: "" };
  const setup = more => {
    const api = { actorId: "s", loadAudiences: vi.fn(async () => [AUDIENCE]), publish: vi.fn(async () => ({ broadcastId: "b" })), listMine: vi.fn(async () => ({ notices: [], hasMore: false })), listDrafts: vi.fn(async () => []), ...more };
    const onNotice = vi.fn();
    return { api, onNotice, page: scope => <App scope={scope}><OfficerNoticeDesk key={scope} api={api} onNotice={onNotice} /></App> };
  };
  const fields = () => [screen.getByLabelText("Title"), screen.getByLabelText("Notice")];
  const write = async () => { type(fields()[0], "Shift swaps"); type(fields()[1], "Read before Friday"); await waitFor(() => expect(screen.getByRole("button", { name: "Post notice" })).toBeEnabled()); };
  const post = () => fireEvent.click(screen.getByRole("button", { name: "Post notice" }));

  it("brings the words back, and asks before a change of scope", async () => {
    const { page } = setup();
    const { rerender } = render(page());
    await write();
    rerender(away());
    rerender(page());
    expect(fields().map(node => node.value)).toEqual(["Shift swaps", "Read before Friday"]);
    expect(scopeChange()).toBe(false);
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “Shift swaps”?");
    answer("Discard changes");
    rerender(page("two"));
    expect(fields().map(node => node.value)).toEqual(["", ""]);
  });

  it.each([["before", false], ["after", true]])("brings the post that waits for confirmation back when its answer was lost %s the person left, with its key", async (_name, leftFirst) => {
    const sent = later();
    const { api, page } = setup({ publish: vi.fn().mockImplementationOnce(() => sent.promise).mockResolvedValue({ broadcastId: "b" }) });
    const { rerender } = render(page());
    await write();
    post();
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1));
    if (leftFirst) rerender(away());
    await act(async () => { sent.fail(lost()); });
    if (!leftFirst) { await screen.findByRole("button", { name: "Retry original" }); rerender(away()); }
    expect(scopeChange()).toBe(false);
    answer("Cancel");
    rerender(page());
    const retry = await screen.findByRole("button", { name: "Retry original" });
    await waitFor(() => expect(retry).toBeEnabled());
    fireEvent.click(retry);
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(2));
    expect(api.publish.mock.calls[1].slice(0, 5)).toEqual(api.publish.mock.calls[0].slice(0, 5));
    await waitFor(() => expect(fields().map(node => node.value)).toEqual(["", ""]));
    rerender(away());
    expect(scopeChange()).toBe(true);
  });

  it("posts under the same key when the answer is lost after the person came back", async () => {
    const sent = later();
    const { api, page } = setup({ publish: vi.fn().mockImplementationOnce(() => sent.promise).mockResolvedValue({ broadcastId: "b" }) });
    const { rerender } = render(page());
    await write();
    post();
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1));
    rerender(away());
    rerender(page());
    expect(fields()[0]).toHaveValue("Shift swaps");
    await act(async () => { sent.fail(lost()); });
    await waitFor(() => expect(screen.getByRole("button", { name: "Post notice" })).not.toHaveAttribute("aria-busy", "true"));
    post();
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(2));
    expect(api.publish.mock.calls[1][4]).toBe(api.publish.mock.calls[0][4]);
  });

  it("starts empty when the notice was posted while the person was away", async () => {
    const sent = later();
    const { api, page } = setup({ publish: vi.fn(() => sent.promise) });
    const { rerender } = render(page());
    await write();
    post();
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1));
    rerender(away());
    await act(async () => { sent.done({ broadcastId: "b" }); });
    rerender(page());
    expect(fields().map(node => node.value)).toEqual(["", ""]);
  });
});

describe("the ballot editor", () => {
  const ballot = { id: "d1", kind: "ballot", scope: "chapter", chapterId: "a", titleEn: "Contract vote", titleEs: "", bodyEn: "", bodyEs: "", closesAt: new Date(Date.now() + 86400000).toISOString(), quorumTarget: 10, state: "draft", active: false,
    options: [{ id: "y", labelEn: "Yes", labelEs: "", orderIndex: 1 }, { id: "n", labelEn: "No", labelEs: "", orderIndex: 2 }] };
  const setup = saveDraft => {
    const api = { load: async () => ({ campaigns: [ballot], canManageUnion: true }), saveDraft };
    return scope => <App scope={scope}><CampaignsView key={scope} api={api} /></App>;
  };
  const heading = () => screen.queryByRole("textbox", { name: "English title" }) ?? document.querySelector(".cam-editor input[minlength]");
  const openNew = async () => fireEvent.click(await screen.findByRole("button", { name: "New campaign" }));

  it("comes back over a menu press, asks before Cancel or another campaign, and is gone in another scope", async () => {
    const page = setup(vi.fn());
    const { rerender } = render(page());
    await openNew();
    fireEvent.click(within(document.querySelector(".cam-editor")).getByRole("button", { name: "Cancel" }));
    expect(question()).toBeNull();
    expect(heading()).toBeNull();
    await openNew();
    type(heading(), "Night shift vote");
    rerender(away());
    rerender(page());
    expect(heading()).toHaveValue("Night shift vote");
    fireEvent.click(await screen.findByRole("button", { name: /^Edit.*Contract vote/ }));
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “Night shift vote”?");
    answer("Cancel");
    expect(heading()).toHaveValue("Night shift vote");
    fireEvent.click(within(document.querySelector(".cam-editor")).getByRole("button", { name: "Cancel" }));
    answer("Discard changes");
    expect(heading()).toBeNull();
    await act(async () => {});
    fireEvent.click(await screen.findByRole("button", { name: /^Edit.*Contract vote/ }));
    type(heading(), "Contract vote 2027");
    rerender(page("two"));
    await screen.findByRole("button", { name: "New campaign" });
    expect(heading()).toBeNull();
  });

  it("forgets a draft saved while the person was away and keeps a refused one", async () => {
    for (const saved of [true, false]) {
      const sent = later();
      const page = setup(() => sent.promise);
      const { rerender, unmount } = render(page());
      fireEvent.click(await screen.findByRole("button", { name: /^Edit.*Contract vote/ }));
      type(heading(), "Contract vote 2027");
      fireEvent.submit(document.querySelector(".cam-editor"));
      rerender(away());
      await act(async () => { if (saved) sent.done({}); else sent.fail(new Error("refused")); });
      rerender(page());
      await screen.findByRole("button", { name: "New campaign" });
      if (saved) expect(heading()).toBeNull(); else expect(heading()).toHaveValue("Contract vote 2027");
      unmount();
    }
  });
});

// Leave while Save runs and come back: the words are there, Save is busy, and
// a second press sends nothing. The answer then empties the form.
describe("a form that comes back while its save still runs", () => {
  const actor = buildQaActor({ userId: "s", organizationId: "o", chapterId: "c", organizationRoles: ["steward"], mfaSatisfied: true, selectedHat: "steward" });
  const issues = { list: async () => ({ canWrite: true, counts: { open: 0, in_progress: 0, closed: 0 }, worksites: [{ id: "u1", name: "North plant", kind: "worksite" }], issues: [], nextBefore: null }), get: async () => ({}) };
  const input = selector => waitFor(() => { const node = document.querySelector(selector); if (!node) throw new Error(selector); return node; });
  it.each([
    ["a workplace issue", send => <WorkplaceIssuesPage api={{ ...issues, save: send }} chapterId="c" initialView={{ status: "", worksite: "", issueId: "" }} />,
      async () => { type(screen.getByRole("textbox", { name: /^Title/ }), "No heat"); type(screen.getByRole("textbox", { name: /What is happening/ }), "Cold"); await screen.findAllByRole("option", { name: "North plant" }); type(document.querySelector(".workplace-issues__side form select"), "u1"); },
      ".workplace-issues__side input:not([type=search]):not([type=date])", "No heat", { id: "i2", members: [], history: [] }],
    ["an official reply", send => <OfficerQaQueue lang="en" actor={actor} questions={[{ id: "q", title: "Who?", body: "Say.", organizationId: "o", chapterId: "c", status: "open", authorDisplayName: "M" }]} onReply={send} />,
      async () => type(screen.getByRole("textbox"), "The steward does it."), "textarea", "The steward does it.", true],
    ["an officer notice", send => <OfficerNoticeDesk api={{ actorId: "s", loadAudiences: async () => [{ value: "chapter", kind: "chapter", chapterId: "a", name: "" }], publish: send, listMine: async () => ({ notices: [], hasMore: false }), listDrafts: async () => [] }} />,
      async () => { type(screen.getByLabelText("Title"), "Swaps"); type(screen.getByLabelText("Notice"), "Read"); await waitFor(() => expect(screen.getByRole("button", { name: "Post notice" })).toBeEnabled()); }, "input[name=title]", "Swaps", { broadcastId: "b" }],
  ])("%s is sent once", async (_name, draw, fill, field, words, reply) => {
    const sent = later();
    const send = vi.fn(() => sent.promise);
    const page = () => <App>{draw(send)}</App>;
    const { rerender } = render(page());
    await input(field);
    await fill();
    fireEvent.submit((await input(field)).closest("form"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    rerender(away());
    rerender(page());
    expect(await input(field)).toHaveValue(words);
    const form = (await input(field)).closest("form");
    await waitFor(() => expect(form.querySelector("button[aria-busy=true]")).not.toBeNull());
    fireEvent.submit(form);
    await act(async () => {});
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => { sent.done(reply); });
    await waitFor(async () => expect(await input(field)).toHaveValue(""));
  });

  it("a ballot is saved once", async () => {
    const sent = later();
    const send = vi.fn(() => sent.promise);
    const page = () => <App><CampaignsView api={{ load: async () => ({ campaigns: [], canManageUnion: true }), saveDraft: send }} /></App>;
    const { rerender } = render(page());
    fireEvent.click(await screen.findByRole("button", { name: "New campaign" }));
    type(document.querySelector(".cam-editor input[minlength]"), "Night vote");
    fireEvent.submit(document.querySelector(".cam-editor"));
    expect(send).toHaveBeenCalledTimes(1);
    rerender(away());
    rerender(page());
    await waitFor(() => expect(document.querySelector(".cam-editor")).toHaveAttribute("aria-busy", "true"));
    fireEvent.submit(document.querySelector(".cam-editor"));
    await act(async () => {});
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => { sent.done({}); });
    await waitFor(() => expect(document.querySelector(".cam-editor")).toBeNull());
  });
});

describe("a save that ends after its page was left", () => {
  const editor = () => document.querySelector(".cam-editor");
  const setup = () => {
    const answer = later();
    const campaigns = [];
    const load = async () => ({ campaigns: [...campaigns], canManageUnion: true });
    const page = scope => <App scope={scope}><CampaignsView key={scope} api={{ load, saveDraft: () => answer.promise }} /></App>;
    return { answer, campaigns, page };
  };
  const start = async page => {
    const view = render(page());
    fireEvent.click(await screen.findByRole("button", { name: "New campaign" }));
    type(document.querySelector(".cam-editor input[minlength]"), "Night vote");
    fireEvent.submit(editor());
    return view;
  };

  it("says that it was saved, and reads the list of the page that is shown again", async () => {
    const { answer, campaigns, page } = setup();
    const { rerender } = await start(page);
    rerender(away());
    rerender(page());
    await waitFor(() => expect(editor()).not.toBeNull());
    expect(told).not.toHaveBeenCalled();
    campaigns.push({ id: "n", kind: "petition", state: "draft", titleEn: "Night vote", titleEs: "", summaryEn: "", summaryEs: "", options: [], opensAt: "2026-12-24T12:00:00Z", closesAt: "2026-12-30T12:00:00Z" });
    await act(async () => { answer.done({}); });
    expect(told.mock.calls).toEqual([["Saved: “Night vote”.", { failure: false }]]);
    await waitFor(() => expect(editor()).toBeNull());
    expect(await screen.findByText("Night vote")).toBeVisible();
  });

  it("says that it is not confirmed, also on another page, and keeps the words", async () => {
    const { answer, page } = setup();
    const { rerender } = await start(page);
    rerender(away());
    await act(async () => { answer.fail(lost()); });
    await waitFor(() => expect(told).toHaveBeenCalledTimes(1));
    expect(told.mock.calls[0][1]).toEqual({ failure: true }); // stays until it is dismissed
    expect(told.mock.calls[0][0]).toBe("Not confirmed: “Night vote”. What you typed is still there. Check if it was saved before you send it again.");
    rerender(page());
    await waitFor(() => expect(document.querySelector(".cam-editor input[minlength]")).toHaveValue("Night vote"));
  });

  it("says nothing to the person who stayed, to the next person, or about words given up", async () => {
    const stayed = setup();
    const first = await start(stayed.page);
    await act(async () => { stayed.answer.done({}); });
    await waitFor(() => expect(editor()).toBeNull());
    first.unmount();
    const switched = setup();
    const second = await start(switched.page);
    second.rerender(away("two"));
    await act(async () => { switched.answer.fail(lost()); });
    second.unmount();
    const reply = later();
    const Note = () => {
      const [text, setText, , { save }] = useKeptDraft("note", "", { label: () => "your note" });
      return <form onSubmit={event => { event.preventDefault(); save(() => reply.promise).catch(() => {}); }}><input value={text} onChange={event => setText(event.target.value)} /></form>;
    };
    const Give = () => { const leave = useLeaveForms(); return <button onClick={() => leave("note", () => {})}>Give up</button>; };
    const { rerender } = render(<App><Note /></App>);
    type(screen.getByRole("textbox"), "Call Rae");
    fireEvent.submit(screen.getByRole("textbox").closest("form"));
    rerender(<App><Give /></App>);
    fireEvent.click(screen.getByRole("button", { name: "Give up" }));
    answer("Discard changes");
    await act(async () => { reply.fail(lost()); await new Promise(resolve => { setTimeout(resolve, 5); }); });
    expect(told).not.toHaveBeenCalled();
  });
});

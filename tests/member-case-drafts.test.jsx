// What a member types on My cases is kept through a menu press and asked about
// before a window that would drop it closes: a new case with its files, a note
// on a case, a retaliation report. It stays in the page's memory
// (src/lib/keptDrafts.jsx), belongs to one person, chapter and hat, and is
// never sent twice when the member leaves while it is being sent.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadLanguage, t } from "../src/lib/i18n.js";
import { sharedEditText } from "../src/lib/i18n/sharedFormEdit.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { CasesView } from "../src/views/CasesView.jsx";

const member = { id: "member-1", organizationId: "org-1", chapterId: "chapter-1", membershipStatus: "active" };
const item = { id: "case-1", reference: "GR-2026-1", title: "Schedule changed", type: "Scheduling", status: "active", step: "Step 1", deadlineValue: "2027-03-01", updates: [], files: [] };
const lost = () => new TypeError("Failed to fetch");
const refused = () => Object.assign(new Error("not allowed"), { code: "42501", status: 403 });
const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };

beforeAll(() => loadLanguage("es"));
afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

function Site({ page, scope, lang, props, shutOff = false, cases = [item] }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang={lang} shutOffAndLegalThreatEnabled={shutOff}><KeptDraftsProvider keeper={keeper}>
    {page === "cases" ? <CasesView data={{ member, cases }} {...props} /> : <h1>Home</h1>}
  </KeptDraftsProvider></LanguageProvider>;
}
function site(props = {}, lang = "en", more = {}) {
  const state = { page: "cases", scope: "robin", lang, props, ...more };
  const view = render(<Site {...state} />);
  const show = async (changes) => { Object.assign(state, changes); view.rerender(<Site {...state} />); await settle(); };
  const tr = (key, vars) => t(lang, key, vars);
  const button = (key, vars, from = screen) => from.getByRole("button", { name: tr(key, vars), hidden: true });
  return {
    tr, button, show,
    leave: () => show({ page: "home" }), back: () => show({ page: "cases" }),
    dialog: () => within(screen.getAllByRole("dialog")[0]),
    question: () => screen.queryByRole("dialog", { name: new RegExp(`^${tr("leave.title", { list: "" }).slice(0, 12).replace(/[¿?]/g, "\\$&")}`) }),
  };
}
const reloadAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href, window.history.state]);

describe.each(["en", "es"])("a new case (%s)", (lang) => {
  const ACCOUNT = "My shift moved to nights on Monday and nobody told me why.";
  const key = (name) => `caseIntake.wizard.${name}`;
  const start = async (props) => {
    const at = site(props, lang);
    fireEvent.click(at.button("mcases.startNewCase"));
    const form = at.dialog();
    fireEvent.change(form.getByRole("textbox", { name: at.tr("caseIntake.title") }), { target: { value: "Moved to nights" } });
    fireEvent.change(form.getByRole("textbox", { name: at.tr("caseIntake.description") }), { target: { value: ACCOUNT } });
    const next = () => fireEvent.click(at.button(key("next"), undefined, form));
    const files = async (...names) => {
      next(); next();
      fireEvent.change(form.getByLabelText(at.tr(key("pickFiles"))), { target: { files: names.map((name) => new File(["x"], name, { type: "application/pdf" })) } });
      await form.findByText(names.at(-1));
      next();
    };
    const send = async () => { fireEvent.click(at.button("cases.createCase", undefined, form)); await settle(); };
    return { ...at, form, next, files, send };
  };
  const waiting = (at) => screen.queryByRole("button", { name: at.tr(key("resume")) });
  const resume = async (at) => { fireEvent.click(waiting(at)); await settle(); return at.dialog(); };

  it("comes back with its words and files, and nothing of it is in the browser's storage", async () => {
    const at = await start({ onCreateCase: vi.fn(), onAddCaseFile: vi.fn() });
    await at.files("schedule.pdf");
    expect(reloadAsks()).toBe(true);
    await at.leave();
    expect(reloadAsks()).toBe(true);
    expect(stored()).not.toMatch(/Moved to nights|My shift|schedule\.pdf/);
    await at.back();
    expect(screen.queryByRole("dialog")).toBeNull();
    const form = await resume(at);
    expect(form.getByText("Moved to nights")).toBeVisible();
    expect(form.getByText(ACCOUNT)).toBeVisible();
    expect(form.getByText("schedule.pdf")).toBeVisible();
  });

  it("is gone for another person, organization, chapter or hat", async () => {
    const at = await start({ onCreateCase: vi.fn() });
    await at.leave();
    await at.show({ scope: "casey" });
    expect(reloadAsks()).toBe(false);
    await at.back();
    expect(waiting(at)).toBeNull();
    await at.show({ scope: "robin" });
    expect(waiting(at)).toBeNull();
  });

  it("asks nothing once its words are erased or it is discarded", async () => {
    const at = await start({ onCreateCase: vi.fn() });
    for (const name of ["caseIntake.title", "caseIntake.description"]) fireEvent.change(at.form.getByRole("textbox", { name: at.tr(name) }), { target: { value: " " } });
    expect(reloadAsks()).toBe(false);
    fireEvent.change(at.form.getByRole("textbox", { name: at.tr("caseIntake.title") }), { target: { value: "Again" } });
    await at.leave();
    await at.back();
    // #15869: one press took the whole filing away.
    fireEvent.click(at.button("caseIntake.discardDraft"));
    fireEvent.click(at.button("confirmAction.cancel", undefined, within(at.question())));
    await settle();
    expect(at.question()).toBeNull();
    expect(waiting(at)).not.toBeNull();
    expect(reloadAsks()).toBe(true);
    fireEvent.click(at.button("caseIntake.discardDraft"));
    fireEvent.click(at.button("leave.discard", undefined, within(at.question())));
    await at.leave();
    expect(reloadAsks()).toBe(false);
    await at.back();
    expect(waiting(at)).toBeNull();
  });

  // While the filing is out nobody knows what a yes would throw away, so nothing is asked yet.
  it("does not ask about a filing that is still out, and keeps its receipt and files", async () => {
    const answer = Promise.withResolvers();
    const at = await start({ onCreateCase: vi.fn(() => answer.promise), onAddCaseFile: vi.fn() });
    await at.files("schedule.pdf");
    await at.send();
    await at.leave();
    await at.back();
    fireEvent.click(at.button("caseIntake.discardDraft"));
    expect(at.question()).toBeNull();
    await act(async () => { answer.resolve({ caseId: "new-case", reference: "GR-2026-9" }); });
    await settle();
    expect(screen.getByText(at.tr(key("filingPaused")))).toBeVisible();
    fireEvent.click(at.button(key("discardFiling")));
    fireEvent.click(at.button("leave.discard", undefined, within(at.question())));
    await settle();
    expect(waiting(at)).toBeNull();
  });

  it("asks nothing when the member opens the case just filed", async () => {
    const filed = { ...item, id: "new-case", reference: "GR-2026-9", title: "Moved to nights" };
    const at = await start({ onCreateCase: vi.fn(async () => ({ caseId: "new-case", reference: "GR-2026-9" })) });
    at.next(); at.next(); at.next();
    await at.send();
    await at.show({ cases: [item, filed] });
    fireEvent.click(at.button(key("openCase")));
    await settle();
    // The opened case hides what lies beside it from a query by role, so look for the question itself.
    expect(document.querySelector(".leave-question")).toBeNull();
    expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(1);
    expect(at.dialog().getAllByText(/GR-2026-9/)[0]).toBeVisible();
  });

  it("is empty when it was created after the member left", async () => {
    const answer = Promise.withResolvers();
    const onCreateCase = vi.fn(() => answer.promise);
    const at = await start({ onCreateCase });
    at.next(); at.next(); at.next();
    await at.send();
    await at.leave();
    await act(async () => { answer.resolve({ caseId: "new-case", reference: "GR-2026-9" }); });
    await settle();
    expect(reloadAsks()).toBe(false);
    await at.back();
    expect(waiting(at)).toBeNull();
    expect(onCreateCase).toHaveBeenCalledOnce();
  });

  it("cannot be sent a second time while its first answer is still out", async () => {
    const answer = Promise.withResolvers();
    const onCreateCase = vi.fn(() => answer.promise);
    const at = await start({ onCreateCase });
    at.next(); at.next(); at.next();
    await at.send();
    await at.leave();
    await at.back();
    const form = await resume(at);
    const creating = at.button("cases.creating", undefined, form);
    fireEvent.click(creating);
    fireEvent.submit(creating.closest("form"));
    await settle();
    expect(onCreateCase).toHaveBeenCalledOnce();
    await act(async () => { answer.resolve({ caseId: "new-case", reference: "GR-2026-9" }); });
    await settle();
    // #15912: the window shows the case it made, as when the member stays.
    expect(at.dialog().getByRole("heading", { name: at.tr(key("created")) })).toBeVisible();
    expect(at.dialog().getByText(at.tr(key("reference"), { reference: "GR-2026-9" }))).toBeVisible();
    expect(at.button(key("openCase"), undefined, at.dialog())).toBeEnabled();
    expect(reloadAsks()).toBe(false);
    expect(onCreateCase).toHaveBeenCalledOnce();
  });

  it("goes on with its files in the window that was opened again before the answer came", async () => {
    const answer = Promise.withResolvers();
    const onAddCaseFile = vi.fn(async () => {});
    const at = await start({ onCreateCase: vi.fn(() => answer.promise), onAddCaseFile });
    await at.files("one.pdf");
    await at.send();
    await at.leave();
    await at.back();
    await resume(at);
    await act(async () => { answer.resolve({ caseId: "new-case", reference: "GR-2026-9" }); });
    await settle();
    expect(onAddCaseFile).toHaveBeenCalledOnce();
    expect(at.dialog().getByText(at.tr(key("reference"), { reference: "GR-2026-9" }))).toBeVisible();
  });

  it("goes on with its files after the case was created without the member there", async () => {
    const answer = Promise.withResolvers();
    const onCreateCase = vi.fn(() => answer.promise);
    const onAddCaseFile = vi.fn(async () => {});
    const at = await start({ onCreateCase, onAddCaseFile });
    await at.files("one.pdf", "two.pdf");
    await at.send();
    await at.leave();
    await act(async () => { answer.resolve({ caseId: "new-case", reference: "GR-2026-9" }); });
    await settle();
    expect(onAddCaseFile).not.toHaveBeenCalled();
    await at.back();
    const form = await resume(at);
    fireEvent.click(at.button(key("retryCaseCheck"), undefined, form));
    await settle();
    expect(onAddCaseFile.mock.calls.map(([caseId, file]) => [caseId, file.name])).toEqual([["new-case", "one.pdf"], ["new-case", "two.pdf"]]);
    expect(onCreateCase).toHaveBeenCalledOnce();
  });

  it("names the file whose upload stopped when the member left, until they have seen it", async () => {
    const onAddCaseFile = vi.fn(() => new Promise(() => {}));
    const at = await start({ onCreateCase: vi.fn(async () => ({ caseId: "new-case", reference: "GR-2026-9" })), onAddCaseFile });
    await at.files("proof.pdf");
    await at.send();
    expect(onAddCaseFile).toHaveBeenCalledOnce();
    await at.leave();
    expect(reloadAsks()).toBe(true);
    await at.back();
    const form = await resume(at);
    expect(form.getByText("proof.pdf")).toBeVisible();
    expect(form.getByRole("alert")).toHaveTextContent(at.tr("offline.unconfirmed"));
    expect(onAddCaseFile).toHaveBeenCalledOnce();
    await at.leave();
    expect(reloadAsks()).toBe(false);
    await at.back();
    expect(waiting(at)).toBeNull();
  });

  it("gives the focus to the draft it kept when the window is closed again", async () => {
    const at = await start({ onCreateCase: vi.fn() });
    await at.leave();
    await at.back();
    waiting(at).focus();
    await resume(at);
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(waiting(at)).toHaveFocus();
  });

  it.each([
    ["refused", refused, "caseIntake.wizard.saveFailed"],
    ["lost", lost, "caseIntake.wizard.unconfirmed"],
  ])("comes back with the reason when its sending was %s meanwhile", async (_state, failure, message) => {
    const answer = Promise.withResolvers();
    const at = await start({ onCreateCase: vi.fn(() => answer.promise) });
    at.next(); at.next(); at.next();
    await at.send();
    await at.leave();
    await act(async () => { answer.reject(failure()); });
    await settle();
    await at.back();
    const form = await resume(at);
    expect(form.getByText(ACCOUNT)).toBeVisible();
    expect(form.getByRole("alert")).toHaveTextContent(at.tr(message, { page: at.tr("nav.myCases") }));
  });
});

const openCase = (at) => { fireEvent.click(screen.getAllByRole("button", { name: /Schedule changed/ })[0]); return at.dialog(); };
const FORMS = [
  { form: "a note", name: "cases.leave.note", tab: "mcases.tabTimeline", send: "onAddCaseUpdate", button: "cases.addNote", sent: "toast.caseNoteSaved",
    refusal: "toast.saveFailed", fields: (at, form) => [[form.getByPlaceholderText(at.tr("caseNotes.memberNotePlaceholder")), "Called HR, no answer"], [form.getByLabelText(at.tr("caseNotes.dateLabel")), "2026-08-02"]] },
  { form: "a retaliation report", name: "cases.leave.report", tab: "mcases.tabSafety", send: "submitRetaliationReport", button: "cases.retaliation.submit", sent: "cases.retaliation.saved",
    refusal: "cases.retaliation.failed", fields: (at, form) => [["person", "Shift lead"], ["incident", "2026-08-02T09:30"], ["activity", "I asked for a Steward"], ["action", "My hours were cut the next day"], ["support", "Come with me"]]
      .map(([name, value]) => [form.getByLabelText(at.tr(`cases.retaliation.${name}`)), value]) },
];

describe.each(["en", "es"].flatMap((lang) => FORMS.map((form) => ({ ...form, lang }))))("$form on a case ($lang)", ({ lang, name, tab, send, button, refusal, fields }) => {
  const setup = (write = vi.fn(async () => {})) => {
    const caseworkApi = { loadRetaliationReports: vi.fn(async () => []), submitRetaliationReport: send === "submitRetaliationReport" ? write : vi.fn() };
    const at = site({ caseworkApi, ...(send === "onAddCaseUpdate" ? { onAddCaseUpdate: write } : {}) }, lang);
    return { ...at, write };
  };
  const fill = async (at, form) => { await settle(); for (const [field, value] of fields(at, form)) fireEvent.change(field, { target: { value } }); };
  const values = (at, form) => fields(at, form).map(([field]) => field.value);
  const typed = (at, form) => fields(at, form).map(([, value]) => value);
  const press = async (at, form) => { fireEvent.submit(at.button(button, undefined, form).closest("form")); await settle(); };
  const words = (at, form) => values(at, form)[0];

  it("comes back with the case, on its own tab", async () => {
    const at = setup();
    await fill(at, openCase(at));
    await at.leave();
    expect(reloadAsks()).toBe(true);
    expect(stored()).not.toMatch(/Called HR|Shift lead|asked for a Steward/);
    await at.back();
    await at.show({ page: "home" });
    await at.back();
    const form = openCase(at);
    await settle();
    expect(values(at, form)).toEqual(typed(at, form));
    expect(form.getByRole("tab", { selected: true })).toHaveTextContent(at.tr(tab));
  });

  it("is gone for another person, organization, chapter or hat", async () => {
    const at = setup();
    await fill(at, openCase(at));
    await at.leave();
    await at.show({ scope: "casey" });
    await at.back();
    const form = openCase(at);
    await settle();
    expect(words(at, form)).toBe("");
    expect(reloadAsks()).toBe(false);
  });

  it("is asked about by name before the window closes, and stays or goes as answered", async () => {
    const at = setup();
    let form = openCase(at);
    await fill(at, form);
    fireEvent.keyDown(window, { key: "Escape" });
    await settle();
    expect(at.question()).toHaveAccessibleName(at.tr("leave.title", { list: at.tr(name) }));
    fireEvent.click(at.button("confirmAction.cancel", undefined, within(at.question())));
    await settle();
    expect(at.question()).toBeNull();
    expect(values(at, form)).toEqual(typed(at, form));
    fireEvent.click(form.getByRole("button", { name: at.tr("dialogs.close") }));
    await settle();
    fireEvent.click(at.button("leave.discard", undefined, within(at.question())));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(reloadAsks()).toBe(false);
    form = openCase(at);
    await settle();
    expect(words(at, form)).toBe("");
  });

  it("leaves nothing once it was sent, also when the answer came after the member left", async () => {
    const answer = Promise.withResolvers();
    const at = setup(vi.fn(() => answer.promise));
    let form = openCase(at);
    await fill(at, form);
    await press(at, form);
    await at.leave();
    await act(async () => { answer.resolve({}); });
    await settle();
    expect(reloadAsks()).toBe(false);
    await at.back();
    form = openCase(at);
    await settle();
    expect(words(at, form)).toBe("");
    expect(at.write).toHaveBeenCalledOnce();
  });

  it("cannot be sent a second time while its first answer is still out", async () => {
    const answer = Promise.withResolvers();
    const at = setup(vi.fn(() => answer.promise));
    let form = openCase(at);
    await fill(at, form);
    await press(at, form);
    await at.leave();
    await at.back();
    form = openCase(at);
    await settle();
    expect(values(at, form)).toEqual(typed(at, form));
    await press(at, form);
    expect(at.write).toHaveBeenCalledOnce();
    await act(async () => { answer.resolve({}); });
    await settle();
    expect(words(at, form)).toBe("");
    expect(at.write).toHaveBeenCalledOnce();
    expect(reloadAsks()).toBe(false);
  });

  it("is emptied while still on screen when the person, chapter or hat changes, with its running send", async () => {
    const answer = Promise.withResolvers();
    const at = setup(vi.fn(() => answer.promise));
    const form = openCase(at);
    await fill(at, form);
    await press(at, form);
    await at.show({ scope: "casey" });
    expect(words(at, form)).toBe("");
    expect(reloadAsks()).toBe(false);
    // The answer to the first person's send says nothing to the next one.
    await act(async () => { answer.reject(refused()); });
    await settle();
    expect(words(at, form)).toBe("");
    expect(form.queryByRole("alert", { hidden: true })).toBeNull();
  });

  it("closes without a question while it is being sent, and is called that in any other question", async () => {
    const answer = Promise.withResolvers();
    const at = setup(vi.fn(() => answer.promise));
    let form = openCase(at);
    await fill(at, form);
    await press(at, form);
    act(() => { allowWorkspaceNavigation("/m/steward", { scopeChange: true }); });
    expect(at.question()).toHaveAccessibleName(at.tr("leave.title", { list: at.tr("leave.beingSent", { what: at.tr(name) }) }));
    fireEvent.click(at.button("confirmAction.cancel", undefined, within(at.question())));
    await settle();
    fireEvent.keyDown(window, { key: "Escape" });
    await settle();
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => { answer.reject(refused()); });
    await settle();
    form = openCase(at);
    await settle();
    expect(values(at, form)).toEqual(typed(at, form));
    expect(form.getByRole("alert")).toHaveTextContent(at.tr(refusal));
    expect(at.write).toHaveBeenCalledOnce();
  });

  it("asks about words typed after the send, while it is still out", async () => {
    const at = setup(vi.fn(() => new Promise(() => {})));
    const form = openCase(at);
    await fill(at, form);
    await press(at, form);
    fireEvent.change(fields(at, form)[0][0], { target: { value: "Something newer" } });
    fireEvent.keyDown(window, { key: "Escape" });
    await settle();
    expect(at.question()).toHaveAccessibleName(at.tr("leave.title", { list: at.tr(name) }));
  });

  it.each([["refused", refused, refusal], ["lost", lost, "offline.unconfirmed"]])("comes back with the reason when its sending was %s", async (_state, failure, message) => {
    const answer = Promise.withResolvers();
    const at = setup(vi.fn(() => answer.promise));
    let form = openCase(at);
    await fill(at, form);
    await press(at, form);
    await at.leave();
    await act(async () => { answer.reject(failure()); });
    await settle();
    await at.back();
    form = openCase(at);
    await settle();
    expect(values(at, form)).toEqual(typed(at, form));
    expect(form.getByRole("alert")).toHaveTextContent(at.tr(message));
  });
});

describe("the case window", () => {
  const api = (rows = []) => ({ loadRetaliationReports: vi.fn(async () => rows), submitRetaliationReport: vi.fn(async () => { throw lost(); }), withdrawRetaliationReport: vi.fn(async () => {}) });

  it("closes at once with nothing typed, or with the words erased", async () => {
    const at = site({ caseworkApi: api() });
    const form = openCase(at);
    fireEvent.click(form.getByRole("button", { name: "Close" }));
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    expect(screen.queryByRole("dialog")).toBeNull();
    const [[note]] = FORMS[0].fields(at, openCase(at));
    fireEvent.change(note, { target: { value: "x" } });
    fireEvent.change(note, { target: { value: "  " } });
    fireEvent.keyDown(window, { key: "Escape" });
    await settle();
    expect(at.question()).toBeNull();
  });

  it("asks one question for everything typed in it", async () => {
    const at = site({ caseworkApi: api(), onUpdateCase: vi.fn() });
    const form = openCase(at);
    await settle();
    for (const { fields } of FORMS) for (const [field, value] of fields(at, form)) fireEvent.change(field, { target: { value } });
    fireEvent.change(form.getByLabelText(at.tr("cases.deadlineField"), { selector: "input" }), { target: { value: "2027-04-01" } });
    fireEvent.keyDown(window, { key: "Escape" });
    await settle();
    const name = at.question().getAttribute("aria-labelledby");
    for (const label of ["your issue note", "your retaliation report", "your changes to the issue"]) expect(document.getElementById(name)).toHaveTextContent(label);
    fireEvent.click(at.button("leave.discard", undefined, within(at.question())));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["en", "es"])("asks one question for the rest while a report is being sent, and a Cancel keeps all of it (%s)", async (lang) => {
    const at = site({ lang, caseworkApi: { ...api(), submitRetaliationReport: vi.fn(() => new Promise(() => {})) }, onUpdateCase: vi.fn() });
    const form = openCase(at);
    await settle();
    const [[note]] = FORMS[0].fields(at, form);
    const deadline = form.getByLabelText(at.tr("cases.deadlineField"), { selector: "input" });
    fireEvent.change(note, { target: { value: "Called HR, no answer" } });
    fireEvent.change(deadline, { target: { value: "2027-04-01" } });
    for (const [field, value] of FORMS[1].fields(at, form)) fireEvent.change(field, { target: { value } });
    fireEvent.submit(at.button("cases.retaliation.submit", undefined, form).closest("form"));
    await settle();
    fireEvent.keyDown(window, { key: "Escape" });
    await settle();
    const name = document.getElementById(at.question().getAttribute("aria-labelledby"));
    for (const key of ["cases.leave.note", "cases.leave.edit"]) expect(name).toHaveTextContent(at.tr(key));
    expect(name).not.toHaveTextContent(at.tr("cases.leave.report"));
    fireEvent.click(at.button("confirmAction.cancel", undefined, within(at.question())));
    await settle();
    expect([note.value, deadline.value]).toEqual(["Called HR, no answer", "2027-04-01"]);
    fireEvent.keyDown(window, { key: "Escape" });
    await settle();
    fireEvent.click(at.button("leave.discard", undefined, within(at.question())));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["refused", refused, "cases.retaliation.failed"], ["lost", lost, "offline.unconfirmed"], ["saved", null, "cases.retaliation.saved"],
  ])("tells the member at once that a report was %s after they left", async (_state, failure, message) => {
    const answer = Promise.withResolvers();
    const onNotice = vi.fn();
    const at = site({ caseworkApi: { ...api(), submitRetaliationReport: vi.fn(() => answer.promise) }, onNotice });
    const form = openCase(at);
    await settle();
    for (const [field, value] of FORMS[1].fields(at, form)) fireEvent.change(field, { target: { value } });
    fireEvent.submit(at.button("cases.retaliation.submit", undefined, form).closest("form"));
    await settle();
    await at.leave();
    expect(onNotice).not.toHaveBeenCalled();
    await act(async () => { if (failure) answer.reject(failure()); else answer.resolve({}); });
    await settle();
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(at.tr(message));
    await at.back();
    openCase(at);
    await settle();
    expect(onNotice).toHaveBeenCalledOnce();
  });

  it("tells nobody else what became of a report", async () => {
    const answer = Promise.withResolvers();
    const onNotice = vi.fn();
    let current = true;
    const at = site({ caseworkApi: { ...api(), submitRetaliationReport: vi.fn(() => answer.promise) }, onNotice, isIntakeChapterCurrent: () => current });
    const form = openCase(at);
    await settle();
    for (const [field, value] of FORMS[1].fields(at, form)) fireEvent.change(field, { target: { value } });
    fireEvent.submit(at.button("cases.retaliation.submit", undefined, form).closest("form"));
    await settle();
    await at.leave();
    current = false;
    await act(async () => { answer.reject(refused()); });
    await settle();
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("files the report of a new shut-off case once, when it was saved after the member left", async () => {
    const answer = Promise.withResolvers();
    const submitRetaliationReport = vi.fn().mockReturnValueOnce(answer.promise).mockResolvedValue({ id: "report-1" });
    const at = site({ caseworkApi: { ...api(), submitRetaliationReport }, onCreateCase: vi.fn(async () => ({ caseId: "new-case", reference: "GR-2026-9" })) }, "en", { shutOff: true });
    fireEvent.click(at.button("mcases.startNewCase"));
    const form = at.dialog();
    const next = () => fireEvent.click(at.button("caseIntake.wizard.next", undefined, form));
    fireEvent.change(form.getByLabelText("Title"), { target: { value: "App locked me out" } });
    next();
    fireEvent.change(form.getByRole("combobox", { name: "Issue type" }), { target: { value: "Account shut off" } });
    // Yesterday: today by UTC can still be tomorrow on this device.
    fireEvent.change(form.getByLabelText("Date it happened"), { target: { value: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10) } });
    for (const [label, value] of [["shutOffPerson", "Platform support"], ["shutOffActivity", "I compared our pay with coworkers"], ["shutOffAction", "The notice says my account is closed"]]) {
      fireEvent.change(form.getByLabelText(at.tr(`caseIntake.${label}`)), { target: { value } });
    }
    next(); next();
    fireEvent.click(at.button("cases.createCase", undefined, form));
    await settle();
    expect(submitRetaliationReport).toHaveBeenCalledOnce();
    await at.leave();
    await act(async () => { answer.resolve({ id: "report-1" }); });
    await settle();
    await at.back();
    fireEvent.click(at.button("caseIntake.wizard.resume"));
    await settle();
    fireEvent.click(at.button("caseIntake.wizard.retryCaseCheck", undefined, at.dialog()));
    await settle();
    const [first, second] = submitRetaliationReport.mock.calls.map(([fields]) => fields);
    expect(first.idempotencyKey).toMatch(/^[\da-f-]{36}$/);
    // The server merges a repeat by its key, so this is the same report.
    expect(second).toEqual(first);
  });

  it("sends a report again under the key of the one whose answer was lost", async () => {
    const caseworkApi = api();
    const at = site({ caseworkApi });
    let form = openCase(at);
    await settle();
    for (const [field, value] of FORMS[1].fields(at, form)) fireEvent.change(field, { target: { value } });
    const send = async () => { fireEvent.submit(at.button("cases.retaliation.submit", undefined, form).closest("form")); await settle(); };
    await send();
    await at.leave();
    await at.back();
    form = openCase(at);
    await settle();
    await send();
    const [first, second] = caseworkApi.submitRetaliationReport.mock.calls.map(([fields]) => fields);
    expect(first.idempotencyKey).toMatch(/^[\da-f-]{36}$/);
    expect(second).toEqual(first);
  });

  // The server stores nothing for a key it has seen: other words under the old
  // key would be answered as normal and lost.
  it.each([["after leaving", true], ["on the same page", false]])("sends a report whose words were changed after a lost answer under a key of its own (%s)", async (_name, leaves) => {
    const caseworkApi = api();
    caseworkApi.submitRetaliationReport.mockRejectedValue(new TypeError("Failed to fetch"));
    const at = site({ caseworkApi });
    let form = openCase(at);
    await settle();
    for (const [field, value] of FORMS[1].fields(at, form)) fireEvent.change(field, { target: { value } });
    const send = async () => { fireEvent.submit(at.button("cases.retaliation.submit", undefined, form).closest("form")); await settle(); };
    await send();
    if (leaves) { await at.leave(); await at.back(); form = openCase(at); await settle(); }
    const [field] = FORMS[1].fields(at, form).find(([, value]) => value === "I asked for a Steward");
    fireEvent.change(field, { target: { value: "Changed after the lost answer" } });
    await send();
    const [first, second] = caseworkApi.submitRetaliationReport.mock.calls.map(([fields]) => fields);
    expect(Object.values(second)).toContain("Changed after the lost answer");
    expect(second.idempotencyKey).toMatch(/^[\da-f-]{36}$/);
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it.each(["en", "es"])("says before an edit is saved that the same field was changed elsewhere meanwhile (%s)", async (lang) => {
    const onUpdateCase = vi.fn(async () => {});
    const at = site({ caseworkApi: api(), onUpdateCase }, lang);
    const field = (key) => at.dialog().getByLabelText(at.tr(key), { selector: "select, input" });
    const clash = () => screen.queryAllByRole("alert").map((line) => line.textContent);
    openCase(at);
    await settle();
    fireEvent.change(field("cases.deadlineField"), { target: { value: "2027-04-01" } });
    await at.leave();
    // On the phone meanwhile: the deadline moved, and the case was resolved.
    await at.show({ page: "cases", cases: [{ ...item, deadlineValue: "2027-03-15", deadline: "Mar 15, 2027", status: "resolved" }] });
    openCase(at);
    await settle();
    expect(field("cases.deadlineField")).toHaveValue("2027-04-01");
    // A field left alone shows what is saved now and has no line.
    expect(field("cases.status")).toHaveValue("resolved");
    expect(clash()).toEqual([sharedEditText(lang, "clash", { field: at.tr("cases.deadlineField"), now: "Mar 15, 2027" })]);
    fireEvent.submit(field("cases.deadlineField").closest("form"));
    await settle();
    expect(onUpdateCase).toHaveBeenCalledExactlyOnceWith("case-1", { status: "resolved", deadline: "2027-04-01" });
    expect(clash()).toEqual([]);
    // Its own save, read again, is nobody else's change, also under newer words.
    fireEvent.change(field("cases.deadlineField"), { target: { value: "2027-05-01" } });
    await at.show({ cases: [{ ...item, deadlineValue: "2027-04-01", status: "resolved" }] });
    expect(field("cases.deadlineField")).toHaveValue("2027-05-01");
    expect(clash()).toEqual([]);
  });

  it("keeps the reason typed for a withdrawal when a new report was saved after the member left, and names it", async () => {
    const answer = Promise.withResolvers();
    const caseworkApi = api([{ id: "report-1", management_person: "Shift lead", adverse_action: "Hours cut", status: "submitted" }]);
    caseworkApi.submitRetaliationReport.mockImplementation(() => answer.promise);
    const at = site({ caseworkApi });
    const form = openCase(at);
    const reason = () => screen.findByLabelText(at.tr("cases.retaliation.reason"));
    fireEvent.change(await reason(), { target: { value: "We settled it" } });
    const fields = FORMS[1].fields(at, form);
    for (const [field, value] of fields) fireEvent.change(field, { target: { value } });
    fireEvent.submit(fields[0][0].closest("form"));
    await settle();
    expect(caseworkApi.submitRetaliationReport).toHaveBeenCalledOnce();
    // The report is on its way, so only the reason is asked about.
    fireEvent.keyDown(window, { key: "Escape" });
    await settle();
    expect(document.getElementById(at.question().getAttribute("aria-labelledby"))).toHaveTextContent(at.tr("leave.title", { list: at.tr("cases.leave.withdrawal") }));
    fireEvent.click(at.button("confirmAction.cancel", undefined, within(at.question())));
    await settle();
    await at.leave();
    await act(async () => { answer.resolve({ id: "report-2" }); });
    await settle();
    expect(reloadAsks()).toBe(true);
    await at.back();
    openCase(at);
    expect(await reason()).toHaveValue("We settled it");
    expect(FORMS[1].fields(at, within(screen.getByRole("dialog"))).map(([field]) => field.value).join("")).toBe("");
  });

  it("asks nothing about a withdrawal that was stored after the member left", async () => {
    const answer = Promise.withResolvers();
    const caseworkApi = api([{ id: "report-1", management_person: "Shift lead", adverse_action: "Hours cut", status: "submitted" }]);
    caseworkApi.withdrawRetaliationReport.mockImplementation(() => answer.promise);
    const at = site({ caseworkApi });
    openCase(at);
    const reason = await screen.findByLabelText(at.tr("cases.retaliation.reason"));
    fireEvent.change(reason, { target: { value: "We settled it" } });
    fireEvent.submit(reason.closest("form"));
    await settle();
    await at.leave();
    expect(reloadAsks()).toBe(true);
    await act(async () => { answer.resolve({}); });
    await settle();
    expect(caseworkApi.withdrawRetaliationReport).toHaveBeenCalledOnce();
    expect(reloadAsks()).toBe(false);
  });

  it("keeps the reason typed for a withdrawal until it is sent", async () => {
    const row = { id: "report-1", management_person: "Shift lead", adverse_action: "Hours cut", status: "submitted" };
    const caseworkApi = api([row]);
    const at = site({ caseworkApi });
    openCase(at);
    const reason = () => screen.findByLabelText(at.tr("cases.retaliation.reason"));
    fireEvent.change(await reason(), { target: { value: "We settled it" } });
    await at.leave();
    await at.back();
    openCase(at);
    expect(await reason()).toHaveValue("We settled it");
    caseworkApi.loadRetaliationReports.mockResolvedValue([{ ...row, status: "withdrawn" }]);
    fireEvent.submit((await reason()).closest("form"));
    await settle();
    expect(caseworkApi.withdrawRetaliationReport).toHaveBeenCalledExactlyOnceWith("report-1", "We settled it");
    expect(reloadAsks()).toBe(false);
  });
});

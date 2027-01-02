// @vitest-environment jsdom
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CaseBulkActions } from "../src/components/CaseBulkActions.jsx";
import { macroEffects, statusAfter } from "../src/features/caseMacros/closingMacro.js";
import { closingMacroReason, closingMacroText } from "../src/lib/i18n/closingMacro.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadCaseClosingFacts } from "../src/lib/caseworkApi.js";
import { DESK_PRACTICE_READS } from "../src/lib/caseDeskApi.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { t as words } from "../src/lib/i18n.js";

// #16618: one press on a macro closed two cases, with deadlines still running.
const ROWS = [
  { id: "c1", reference: "GR-1", title: "Schedule", step: "Step 1", status: "active", stewardUserId: "u1", stewardName: "Ana Ruiz" },
  { id: "c2", reference: "GR-2", title: "Overtime", step: "Step 2", status: "active" },
  { id: "c3", reference: "GR-3", title: "Breaks", step: "Step 2", status: "active" },
];
const NOTE = { kind: "add_note", body: "Settled with the employer." };
const RESOLVE = { kind: "set_status", status: "resolved" };
const CLOSE = { id: "m1", name: "Close as settled", active: true, actions: [NOTE, RESOLVE] };
const due = (id, dueAt, more) => ({ id, source: "step", kind: "procedure", label: "Step 1", dueAt, timeZone: "America/New_York", missed: false, ...more });
const facts = (changes = {}) => [
  { id: "c1", reference: "GR-1", status: "active", deadlines: [due("d1", "2099-12-31T04:59:59Z")], ...changes.c1 },
  { id: "c2", reference: "GR-2", status: "active", deadlines: [due("d2", "2099-12-31", { source: "case" })], ...changes.c2 },
];
const deskApi = (changes) => ({
  listMacros: vi.fn(async () => [CLOSE]),
  loadCaseClosingFacts: vi.fn(async () => facts()),
  applyMacro: vi.fn(async () => ({ macroId: "m1", caseCount: 2, actionsApplied: 4, actionsSkipped: 0 })),
  ...changes,
});
const list = (...macros) => vi.fn(async () => macros);

function Desk({ api, lang, onDone, rows, clock }) {
  const [selection, setSelection] = useState(["c1", "c2"]);
  return <LanguageProvider lang={lang}>
    <CaseBulkActions rows={rows} selection={selection} onSelectionChange={setSelection} api={api} onDone={onDone} clock={clock} t={(key, vars) => words(lang, key, vars)} />
    <button type="button" onClick={() => setSelection(["c1", "c3"])}>other issues</button>
    <output data-testid="selection">{selection.join()}</output>
  </LanguageProvider>;
}
const open = async (api, { lang = "en", name = /Close as settled/, onDone = async () => {}, rows = ROWS, clock } = {}) => {
  const view = render(<Desk api={api} lang={lang} onDone={onDone} rows={rows} clock={clock} />);
  fireEvent.click(screen.getByRole("button", { name: "Macros" }));
  const button = await screen.findByRole("button", { name });
  button.focus();
  return { ...view, button };
};
const press = async (api, options) => {
  const view = await open(api, options);
  fireEvent.click(view.button);
  return { ...view, dialog: await screen.findByRole("dialog") };
};
const ready = (dialog, name = /Run and close 2 issues/) => waitFor(() => {
  const button = within(dialog).getByRole("button", { name });
  expect(button).toBeEnabled();
  return button;
});
const selected = () => screen.getByTestId("selection").textContent;

describe("a macro that closes cases asks first", () => {
  it.each([
    ["en", ["Add a note the worker can read: “Settled with the employer.”", "Set the status to Resolved. This closes the issue."], "Run “Close as settled” on 2 issues?", "2 issues close", "2 deadlines are still running", ["Step deadline · Step 1: Dec 30, 2099, 11:59 PM EST", "Issue deadline: Dec 31, 2099"], /Run and close 2 issues/, "Cancel"],
    ["es", ["Añadir una nota que el trabajador puede leer: «Settled with the employer.»", "Poner el estado Resuelto. Esto cierra el asunto."], "¿Aplicar «Close as settled» a 2 asuntos?", "Se cierran 2 asuntos", "Siguen corriendo 2 plazos", ["Plazo del paso · Step 1: 30 dic 2099, 11:59 p. m. EST", "Plazo del asunto: 31 dic 2099"], /Aplicar y cerrar 2 asuntos/, "Cancelar"],
  ])("%s: names the actions, the cases and each running deadline, and Cancel changes nothing", async (lang, actions, title, closes, total, deadlines, confirm, cancel) => {
    const api = deskApi();
    const { button, dialog } = await press(api, { lang });
    expect(button).toHaveAccessibleDescription(actions.join(" "));
    await ready(dialog, confirm);
    expect(within(dialog).getByRole("heading", { name: title })).toBeTruthy();
    expect([...dialog.querySelectorAll(".macro-actions li")].map((node) => node.textContent)).toEqual(actions);
    expect(dialog).toHaveTextContent(closes);
    expect(within(dialog).getByRole("status")).toHaveTextContent(total);
    expect([...dialog.querySelectorAll(".closing-macro__cases b")].map((node) => node.textContent)).toEqual(["GR-1", "GR-2"]);
    expect([...dialog.querySelectorAll(".closing-macro__cases ul li")].map((node) => node.textContent.trim())).toEqual(deadlines);
    // Nobody is told about a closed case yet, so the question promises nothing.
    expect(dialog.textContent).not.toMatch(/notif|notice|will be told|aviso|se avisa/i);
    fireEvent.click(within(dialog).getByRole("button", { name: cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.applyMacro).not.toHaveBeenCalled();
    expect(selected()).toBe("c1,c2");
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it.each([
    ["en", "No running deadline: GR-1, GR-2", "", /Run and close 2 issues/, "Cancel"],
    ["es", "Sin plazos en curso: GR-1, GR-2", "", /Aplicar y cerrar 2 asuntos/, "Cancelar"],
    ["en", "No running deadline: GR-1", "Issue deadline: Dec 31, 2099", /Run and close 2 issues/, "Cancel"],
    ["es", "Sin plazos en curso: GR-1", "Plazo del asunto: 31 dic 2099", /Aplicar y cerrar 2 asuntos/, "Cancelar"],
  ])("%s: names each case once before cancellation (%s)", async (lang, undated, date, confirm, cancel) => {
    const api = deskApi({ loadCaseClosingFacts: vi.fn(async () => facts({
      c1: { deadlines: [] }, c2: date ? {} : { deadlines: [] },
    })) });
    const { dialog } = await press(api, { lang });
    await ready(dialog, confirm);
    expect(within(dialog).getByText(undated)).toBeVisible();
    expect(dialog.textContent.match(/GR-\d+/g)?.sort()).toEqual(["GR-1", "GR-2"]);
    if (date) {
      expect(within(dialog).getByText(date)).toBeVisible();
      expect(dialog).toHaveTextContent(closingMacroText(lang, "stay"));
    } else {
      expect(dialog.querySelector(".closing-macro__cases")).toBeNull();
      expect(dialog).not.toHaveTextContent(closingMacroText(lang, "stay"));
    }
    fireEvent.click(within(dialog).getByRole("button", { name: cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.applyMacro).not.toHaveBeenCalled();
    expect(selected()).toBe("c1,c2");
  });

  it("runs once on a double press, for the cases it named, and says so", async () => {
    let answer;
    const api = deskApi({ applyMacro: vi.fn(() => new Promise((resolve) => { answer = resolve; })) });
    const { dialog } = await press(api);
    const confirm = await ready(dialog);
    fireEvent.click(confirm); fireEvent.click(confirm);
    await waitFor(() => expect(api.applyMacro).toHaveBeenCalled());
    fireEvent.click(confirm);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    await act(async () => { answer({ macroId: "m1", caseCount: 2, actionsApplied: 4, actionsSkipped: 0 }); });
    expect(api.applyMacro).toHaveBeenCalledExactlyOnceWith("m1", ["c1", "c2"], expect.stringMatching(/^[0-9a-f-]{36}$/));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(selected()).toBe("");
    const result = screen.getByText("Close as settled: 4 actions applied, 0 already done.");
    await waitFor(() => expect(document.activeElement).toBe(result));
  });

  it.each([
    ["a deadline", { loadCaseClosingFacts: vi.fn().mockResolvedValueOnce(facts()).mockResolvedValue(facts({ c1: { deadlines: [due("d1", "2099-12-20T04:59:59Z")] } })) }, "Dec 19, 2099"],
    ["an issue", { loadCaseClosingFacts: vi.fn().mockResolvedValueOnce(facts()).mockResolvedValue(facts({ c1: { status: "resolved" } })) }, "1 of the selected issues is already Resolved."],
    ["the macro", { listMacros: vi.fn().mockResolvedValueOnce([CLOSE]).mockResolvedValueOnce([CLOSE]).mockResolvedValue([{ ...CLOSE, actions: [{ ...NOTE, body: "Withdrawn." }, RESOLVE] }]) }, "Withdrawn."],
  ])("asks again when %s changed under an open question", async (_what, changes, now) => {
    const api = deskApi(changes);
    const { dialog } = await press(api);
    fireEvent.click(await ready(dialog));
    const alert = await within(dialog).findByText(closingMacroText("en", "changed"));
    expect(api.applyMacro).not.toHaveBeenCalled();
    expect(dialog).toHaveTextContent(now);
    // A second press of the same key must not answer the changed question.
    expect(document.activeElement).toBe(alert);
    fireEvent.click(await ready(dialog, /Run and close/));
    await waitFor(() => expect(api.applyMacro).toHaveBeenCalledTimes(1));
  });

  it("drops the question when other cases are selected", async () => {
    const api = deskApi();
    const { dialog } = await press(api);
    await ready(dialog);
    fireEvent.click(screen.getByText("other issues"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText(closingMacroText("en", "selection"))).toBeTruthy();
    expect(api.applyMacro).not.toHaveBeenCalled();
  });

  it.each([
    ["deadlines", new Error("network")],
    ["cases", Object.assign(new Error("case not found"), { code: "P0002" })],
    ["signIn", Object.assign(new Error("Load running deadlines: mfa required"), { code: "42501" })],
  ])("%s: what cannot be read is said and holds the confirmation until a check succeeds", async (reason, cause) => {
    const api = deskApi({ loadCaseClosingFacts: vi.fn().mockRejectedValueOnce(cause).mockResolvedValue(facts()) });
    const { dialog } = await press(api);
    expect(await within(dialog).findByText(closingMacroReason("en", reason))).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: /Run on 2 issues/ });
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAccessibleDescription(closingMacroText("en", "hold"));
    expect(dialog.querySelector(".closing-macro__cases")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Check again" }));
    await ready(dialog);
    expect(api.applyMacro).not.toHaveBeenCalled();
  });

  it("holds the confirmation when the check before the write fails, or the desk has no deadline reader", async () => {
    const api = deskApi({ loadCaseClosingFacts: vi.fn().mockResolvedValueOnce(facts()).mockRejectedValue(new Error("network")) });
    const { dialog, unmount } = await press(api);
    fireEvent.click(await ready(dialog));
    const alert = await within(dialog).findByText(closingMacroReason("en", "deadlines"));
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(api.applyMacro).not.toHaveBeenCalled();
    unmount();
    const bare = deskApi({ loadCaseClosingFacts: undefined });
    expect(await within((await press(bare)).dialog).findByText(closingMacroReason("en", "noReader"))).toBeTruthy();
    expect(bare.applyMacro).not.toHaveBeenCalled();
  });

  it("says what closes, what is closed already, what has no deadline and what is past due", async () => {
    const api = deskApi({ loadCaseClosingFacts: vi.fn(async () => facts({
      c1: { deadlines: [due("d0", "2020-01-02", { kind: "filing", label: "MA filing window" }), due("d1", "2099-12-31T04:59:59Z", { missed: true })] },
      c2: { status: "resolved", deadlines: [] },
    })) });
    const { dialog } = await press(api);
    await ready(dialog, /Run and close 1 issue$/);
    for (const text of ["1 issue closes", "1 of the selected issues is already Resolved.", "No running deadline: GR-2", "Filing · MA filing window: Jan 2, 2020", closingMacroText("en", "filing"), closingMacroText("en", "stay")]) expect(dialog).toHaveTextContent(text);
    expect(within(dialog).getAllByText("(past due, still open)")).toHaveLength(2);
  });

  it("shows a deadline on the desk's clock, and on its own where that differs", async () => {
    const api = deskApi({ loadCaseClosingFacts: vi.fn(async () => facts({ c1: { deadlines: [due("d1", "2099-12-31T04:59:59Z", { timeZone: "America/Chicago" })] } })) });
    const { dialog } = await press(api, { clock: { zone: "America/New_York", released: true } });
    await ready(dialog);
    expect(dialog).toHaveTextContent("Dec 30, 2099, 11:59 PM EST (Dec 30, 2099, 10:59 PM CST)");
  });

  it("names the people a macro assigns, and does not run for somebody it cannot name", async () => {
    const assign = { id: "m1", name: "Close as settled", active: true, actions: [{ kind: "assign", stewardId: "u9", coordinatorId: null }, RESOLVE] };
    const named = deskApi({ listMacros: list(assign), loadStaffCandidates: vi.fn(async () => [{ userId: "u9", fullName: "Ben Cho", roles: ["steward"] }]) });
    const { dialog, unmount } = await press(named);
    await ready(dialog);
    expect(dialog).toHaveTextContent("Committee member: Ben Cho. Campaign lead: nobody (whoever has the role now is removed).");
    unmount();
    const unnamed = deskApi({ listMacros: list(assign) });
    expect(await within((await press(unnamed)).dialog).findByText(closingMacroReason("en", "person"))).toBeTruthy();
    expect(unnamed.applyMacro).not.toHaveBeenCalled();
  });
});

describe("what a macro does decides, never its name", () => {
  it("asks for a harmless name that closes, and not for a closing name that does not", async () => {
    const api = deskApi({ listMacros: list({ ...CLOSE, name: "Tidy up" }, { id: "m2", name: "Close the issue", active: true, actions: [NOTE] }) });
    const { dialog } = await press(api, { name: "Tidy up" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Close the issue" }));
    await waitFor(() => expect(api.applyMacro).toHaveBeenCalledExactlyOnceWith("m2", ["c1", "c2"], expect.any(String)));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // #16739: between the page's last look and the save a colleague can make it a
  // closing macro. The server compares its own mark of that look and runs nothing.
  describe.each(["en", "es"])("a macro that closes nothing goes with the server's mark (%s)", (lang) => {
    const NOTE_ONLY = { ...CLOSE, name: "Close as settled", actions: [NOTE] };
    const newer = () => Object.assign(new Error("case changed"), { code: "PT409" });
    const run = async (changes) => {
      const calls = [];
      const api = deskApi({ listMacros: vi.fn(async () => { calls.push("macro"); return [NOTE_ONLY]; }), loadMacroState: vi.fn(async () => { calls.push("mark"); return `mark-${api.loadMacroState.mock.calls.length}`; }),
        applyMacro: vi.fn(async () => ({ macroId: "m1", caseCount: 2, actionsApplied: 2, actionsSkipped: 0 })), ...changes });
      const view = await open(api, { lang });
      calls.length = 0;
      await act(async () => { fireEvent.click(view.button); });
      return { api, calls };
    };

    it("reads the mark before the macro and sends it", async () => {
      const { api, calls } = await run();
      expect(calls).toEqual(["mark", "macro"]);
      expect(api.applyMacro).toHaveBeenCalledExactlyOnceWith("m1", ["c1", "c2"], expect.any(String), "mark-1");
      expect(selected()).toBe("");
    });

    it("asks first when it was made a closing one after that look", async () => {
      let stored = NOTE_ONLY;
      const { api } = await run({ listMacros: vi.fn(async () => [stored]), applyMacro: vi.fn(async () => { stored = CLOSE; throw newer(); }) });
      expect(await screen.findByRole("dialog")).toBeInTheDocument();
      expect(api.applyMacro).toHaveBeenCalledTimes(1);
      expect(selected()).toBe("c1,c2");
    });

    it("still says that an earlier try is unconfirmed when the next one was stopped twice", async () => {
      const applyMacro = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockRejectedValue(newer());
      const { api } = await run({ applyMacro });
      expect(await screen.findByRole("alert")).toHaveTextContent(closingMacroText(lang, "unconfirmed"));
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: NOTE_ONLY.name })); });
      expect(applyMacro).toHaveBeenCalledTimes(3);
      expect(new Set(applyMacro.mock.calls.map((call) => call[2])).size).toBe(1);
      expect(api.applyMacro).toBe(applyMacro);
      expect(await screen.findByRole("alert")).toHaveTextContent(closingMacroText(lang, "retryRefused", { reason: closingMacroText(lang, "stopped") }));
    });

    // The first try is still in doubt when the next one is stopped, and then the macro was edited or could not be read.
    it.each([
      ["was edited", async () => [{ ...NOTE_ONLY, actions: [{ ...NOTE, body: "Another note." }] }], "unconfirmedEdited"],
      ["could not be read", async () => { throw new TypeError("Failed to fetch"); }, "stillInDoubt"],
    ])("keeps the doubt about an earlier try when the macro %s before the second look", async (_what, second, key) => {
      const applyMacro = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockRejectedValue(newer());
      const { api } = await run({ applyMacro });
      expect(await screen.findByRole("alert")).toHaveTextContent(closingMacroText(lang, "unconfirmed"));
      api.listMacros.mockImplementationOnce(async () => [NOTE_ONLY]).mockImplementation(second);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: NOTE_ONLY.name })); });
      expect(applyMacro).toHaveBeenCalledTimes(2);
      expect(await screen.findByRole("alert")).toHaveTextContent(closingMacroText(lang, key, { reason: closingMacroText(lang, "macroRead") }));
    });

    it("runs over the cases as they are when only a case had changed, under the same key", async () => {
      const applyMacro = vi.fn().mockRejectedValueOnce(newer()).mockResolvedValue({ macroId: "m1", caseCount: 2, actionsApplied: 2, actionsSkipped: 0 });
      const { api } = await run({ applyMacro });
      await waitFor(() => expect(applyMacro).toHaveBeenCalledTimes(2));
      expect(applyMacro.mock.calls.map((call) => call[3])).toEqual(["mark-1", "mark-2"]);
      expect(applyMacro.mock.calls[0][2]).toBe(applyMacro.mock.calls[1][2]);
      expect(api.loadMacroState).toHaveBeenCalledTimes(2);
      expect(selected()).toBe("");
    });

    // Twice stopped, the page does not know which of them changed: the macro, a case or a deadline (#16739).
    it("stops after the second change and says that it did not run", async () => {
      const { api } = await run({ applyMacro: vi.fn(async () => { throw newer(); }) });
      expect(await screen.findByText(closingMacroText(lang, "stopped"))).toBeInTheDocument();
      expect(api.applyMacro).toHaveBeenCalledTimes(2);
      expect(selected()).toBe("c1,c2");
    });

    it("runs as before when the server has no mark or does not answer", async () => {
      const { api } = await run({ loadMacroState: vi.fn(async () => { throw new TypeError("Failed to fetch"); }) });
      expect(api.applyMacro).toHaveBeenCalledExactlyOnceWith("m1", ["c1", "c2"], expect.any(String));
    });
  });

  it("asks when the stored macro closes cases and the open list does not know it yet", async () => {
    const old = { ...CLOSE, actions: [NOTE] };
    const api = deskApi({ listMacros: vi.fn().mockResolvedValueOnce([old]).mockResolvedValue([CLOSE]) });
    const { dialog } = await press(api);
    await ready(dialog);
    expect(api.applyMacro).not.toHaveBeenCalled();
  });

  it.each([
    ["edited", vi.fn().mockResolvedValueOnce([{ ...CLOSE, actions: [NOTE] }]).mockResolvedValue([{ ...CLOSE, actions: [{ ...NOTE, body: "Another note." }] }])],
    ["gone", vi.fn().mockResolvedValueOnce([{ ...CLOSE, actions: [NOTE] }]).mockResolvedValue([])],
    ["macroRead", vi.fn().mockResolvedValueOnce([{ ...CLOSE, actions: [NOTE] }]).mockRejectedValue(new Error("network"))],
  ])("%s: a macro that is not the one on the screen is not run", async (reason, listMacros) => {
    const api = deskApi({ listMacros });
    const { button } = await open(api);
    fireEvent.click(button);
    expect(await screen.findByText(closingMacroText("en", reason))).toBeTruthy();
    expect(api.applyMacro).not.toHaveBeenCalled();
    expect(selected()).toBe("c1,c2");
  });

  it("does not run an action it does not know, and says why", async () => {
    const api = deskApi({ listMacros: list({ ...CLOSE, actions: [{ kind: "archive_case" }, RESOLVE] }) });
    const { button } = await open(api);
    expect(button).toHaveAccessibleDescription(closingMacroText("en", "blocked"));
    fireEvent.click(button);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.applyMacro).not.toHaveBeenCalled();
  });

  it("reads the effect from the actions", () => {
    const effects = (...actions) => macroEffects({ actions });
    expect(effects(NOTE)).toEqual({ known: true, closes: false });
    expect(effects(NOTE, RESOLVE)).toEqual({ known: true, closes: true });
    for (const bad of [{ kind: "set_status", status: "closed" }, { kind: "constructor" }, { kind: "assign" }, { kind: "add_note", body: " " }, { kind: "add_alert", alertKind: "legal", severity: "loud", message: "Call." }, null]) expect(effects(bad).known).toBe(false);
    expect(macroEffects({ actions: [] }).known).toBe(false);
    expect(macroEffects(null).known).toBe(false);
    expect(statusAfter([RESOLVE], "resolved")).toEqual({ closed: false, status: "resolved" });
    expect(statusAfter([RESOLVE, { kind: "set_status", status: "active" }], "active")).toEqual({ closed: true, status: "active" });
  });
});


describe.each(["en", "es"])("%s: rechecking a macro before dispatch", (lang) => {
  const confirm = lang === "es" ? /Aplicar y cerrar/ : /Run and close/;
  const replay = { macroId: "m1", caseCount: 2, actionsApplied: 0, actionsSkipped: 4 };

  it("refreshes the coordinator desk after Clear without replacing newer choices", async () => {
    const cases = ROWS.slice(0, 2).map((row) => ({ ...row, memberName: "Fictional member", openStepDeadlines: [] }));
    let finish;
    const api = deskApi({
      listMacros: list({ ...CLOSE, actions: [NOTE] }),
      bulkUpdateCases: vi.fn(), loadDesk: vi.fn(async () => ({ cases, kpis: {} })),
      applyMacro: vi.fn(() => new Promise((resolve) => { finish = resolve; })),
    });
    render(<LanguageProvider lang={lang}><CoordinatorView api={api} accessActor={{ mfaSatisfied: true }}
      data={{ member: { id: "me", organizationId: "org", chapterId: "chapter" } }} /></LanguageProvider>);
    const checkbox = (reference) => screen.getByRole("checkbox", { name: words(lang, "caseBulk.selectCase", { reference }) });
    fireEvent.click(await screen.findByRole("checkbox", { name: words(lang, "caseBulk.selectAllVisible") }));
    fireEvent.click(screen.getByRole("button", { name: "Macros" }));
    fireEvent.click(await screen.findByRole("button", { name: CLOSE.name }));
    await waitFor(() => expect(api.applyMacro).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: words(lang, "caseBulk.clear") }));
    fireEvent.click(checkbox("GR-2"));
    expect(api.loadDesk).toHaveBeenCalledOnce();
    await act(async () => { finish({ ...replay, actionsApplied: 2, actionsSkipped: 0 }); });
    expect(api.loadDesk).toHaveBeenCalledTimes(2);
    expect(checkbox("GR-1")).not.toBeChecked();
    expect(checkbox("GR-2")).toBeChecked();
    expect(screen.getByText(words(lang, "caseBulk.macroApplied", { name: CLOSE.name, count: 2, skipped: 0 }))).toBeTruthy();
    expect(api.applyMacro).toHaveBeenCalledOnce();
  });

  it.each(["another desk", "access lost and restored"])("ignores a completed write after switching to %s", async (change) => {
    let finish;
    const api = deskApi({ listMacros: list({ ...CLOSE, actions: [NOTE] }),
      applyMacro: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
    const onDone = vi.fn();
    const onSelectionChange = vi.fn();
    const bar = (key, canWrite) => <LanguageProvider lang={lang}><CaseBulkActions key={key}
      rows={ROWS} api={api} selection={["c1", "c2"]} canWrite={canWrite} onSelectionChange={onSelectionChange}
      onDone={onDone} t={(name, vars) => words(lang, name, vars)} /></LanguageProvider>;
    const view = render(bar("first", true));
    fireEvent.click(screen.getByRole("button", { name: "Macros" }));
    fireEvent.click(await screen.findByRole("button", { name: CLOSE.name }));
    await waitFor(() => expect(api.applyMacro).toHaveBeenCalledOnce());
    if (change === "another desk") view.rerender(bar("second", true));
    else { view.rerender(bar("first", false)); view.rerender(bar("first", true)); }
    await act(async () => { finish({ ...replay, actionsApplied: 2, actionsSkipped: 0 }); });
    expect(onDone).not.toHaveBeenCalled();
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(screen.queryByText(words(lang, "caseBulk.macroApplied", { name: CLOSE.name, count: 2, skipped: 0 }))).toBeNull();
  });

  it("reports a failed refresh without undoing Clear or repeating the write", async () => {
    let finish;
    const api = deskApi({ listMacros: list({ ...CLOSE, actions: [NOTE] }),
      applyMacro: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
    const { button } = await open(api, { lang, onDone: vi.fn().mockRejectedValue(new Error("network")) });
    fireEvent.click(button);
    await waitFor(() => expect(api.applyMacro).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: words(lang, "caseBulk.clear") }));
    await act(async () => { finish({ ...replay, actionsApplied: 2, actionsSkipped: 0 }); });
    expect(screen.getByRole("alert")).toHaveTextContent(closingMacroText(lang, "refresh"));
    expect(selected()).toBe("");
    expect(api.applyMacro).toHaveBeenCalledOnce();
  });

  it("keeps a lost reply visible when the retry cannot read deadlines", async () => {
    const api = deskApi({ applyMacro: vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValue(replay) });
    const { dialog } = await press(api, { lang });
    fireEvent.click(await ready(dialog, confirm));
    const warning = closingMacroText(lang, "unconfirmed");
    await within(dialog).findByText(warning);
    api.loadCaseClosingFacts.mockRejectedValueOnce(new Error("network"));
    fireEvent.click(await ready(dialog, confirm));
    const again = await within(dialog).findByRole("button", { name: closingMacroText(lang, "again") });
    expect(dialog).toHaveTextContent(lang === "es" ? /No pudimos leer todos los plazos/ : /couldn’t read every running deadline/);
    expect(dialog).toHaveTextContent(warning);
    expect(dialog).not.toHaveTextContent(/Nothing was run|No se aplicó nada/);
    expect(within(dialog).getByRole("button", { name: lang === "es" ? /Aplicar a 2/ : /Run on 2/ })).toBeDisabled();
    expect(api.applyMacro).toHaveBeenCalledOnce();
    fireEvent.click(again);
    const retry = await ready(dialog, confirm);
    expect(dialog).toHaveTextContent(warning);
    expect(api.applyMacro).toHaveBeenCalledOnce();
    fireEvent.click(retry);
    await screen.findByText(words(lang, "caseBulk.macroApplied", { name: CLOSE.name, count: 0, skipped: 4 }));
    expect(api.applyMacro).toHaveBeenCalledTimes(2);
    expect(api.applyMacro.mock.calls[1]).toEqual(api.applyMacro.mock.calls[0]);
    expect(screen.queryByText(warning)).toBeNull();
  });

  it("keeps the earlier warning if a reopened batch cannot read the macro", async () => {
    const api = deskApi({ applyMacro: vi.fn().mockRejectedValue(new Error("network")) });
    const { dialog, button } = await press(api, { lang });
    fireEvent.click(await ready(dialog, confirm));
    const warning = closingMacroText(lang, "unconfirmed");
    await within(dialog).findByText(warning);
    fireEvent.click(within(dialog).getByRole("button", { name: lang === "es" ? "Cancelar" : "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    api.listMacros.mockRejectedValueOnce(new Error("network"));
    fireEvent.click(button);
    const reopened = await screen.findByRole("dialog");
    await within(reopened).findByText(closingMacroReason(lang, "macroRead"));
    expect(reopened).toHaveTextContent(warning);
    expect(reopened).not.toHaveTextContent(/Nothing was run|No se aplicó nada/);
    expect(api.applyMacro).toHaveBeenCalledOnce();
  });

  it("keeps the original key after a lost answer and a later refusal until a replay receipt", async () => {
    const api = deskApi({ applyMacro: vi.fn().mockRejectedValueOnce(new Error("network"))
      .mockRejectedValueOnce(Object.assign(new Error("denied"), { code: "42501" })).mockResolvedValue(replay) });
    const { dialog } = await press(api, { lang });
    for (const reason of [closingMacroText(lang, "unconfirmed"), words(lang, "rpcError.notPermitted")]) {
      fireEvent.click(await ready(dialog, confirm));
      await within(dialog).findByText(reason, { exact: false });
      expect(selected()).toBe("c1,c2");
    }
    fireEvent.click(await ready(dialog, confirm));
    await screen.findByText(words(lang, "caseBulk.macroApplied", { name: CLOSE.name, count: 0, skipped: 4 }));
    const [first, second, third] = api.applyMacro.mock.calls;
    expect([second, third]).toEqual([first, first]);
    expect(selected()).toBe("");
  });

  it("holds missing and mismatched receipts without claiming success or changing the key", async () => {
    const applyMacro = vi.fn().mockResolvedValue(replay);
    const bad = [null, {}, { ...replay, macroId: "other" }, { ...replay, caseCount: 1 },
      { ...replay, actionsSkipped: 3 }, { ...replay, actionsApplied: -1, actionsSkipped: 5 },
      { ...replay, actionsApplied: 0.5, actionsSkipped: 3.5 }];
    for (const receipt of bad) applyMacro.mockResolvedValueOnce(receipt);
    const onDone = vi.fn();
    const { dialog } = await press(deskApi({ applyMacro }), { lang, onDone });
    for (const _receipt of bad) {
      await act(async () => { fireEvent.click(await ready(dialog, confirm)); });
      expect(screen.queryByRole("dialog")).toBe(dialog);
      expect(within(dialog).getByRole("alert")).toHaveTextContent(closingMacroText(lang, "unconfirmed"));
      expect(selected()).toBe("c1,c2");
      expect(onDone).not.toHaveBeenCalled();
    }
    fireEvent.click(await ready(dialog, confirm));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(applyMacro).toHaveBeenCalledTimes(bad.length + 1);
    expect(new Set(applyMacro.mock.calls.map((call) => call[2])).size).toBe(1);
  });

  it.each(["before", "during", "restored", "note only", "other cases and back", "unmounted"])("invalidates pending authority: %s", async (mode) => {
    const direct = mode === "note only";
    const macro = direct ? { ...CLOSE, actions: [NOTE] } : CLOSE;
    const api = deskApi({ listMacros: list(macro) });
    const bar = (canWrite, selection = ["c1", "c2"]) => <LanguageProvider lang={lang}><CaseBulkActions
      api={api} canWrite={canWrite} rows={ROWS} selection={selection} onSelectionChange={vi.fn()} t={(key, vars) => words(lang, key, vars)} /></LanguageProvider>;
    const view = render(bar(true));
    fireEvent.click(screen.getByRole("button", { name: "Macros" }));
    const button = await screen.findByRole("button", { name: CLOSE.name });
    let release;
    const hold = () => new Promise((resolve) => { release = resolve; });
    if (direct) api.listMacros.mockImplementationOnce(hold);
    fireEvent.click(button);
    if (!direct) {
      const yes = await ready(await screen.findByRole("dialog"), confirm);
      if (mode !== "before") {
        api.loadCaseClosingFacts.mockImplementationOnce(hold);
        fireEvent.click(yes);
      }
    }
    if (mode === "unmounted") view.unmount();
    else if (mode === "other cases and back") view.rerender(bar(true, ["c2", "c3"]));
    else view.rerender(bar(false));
    if (!["during", "unmounted"].includes(mode)) view.rerender(bar(true));
    if (mode !== "before") {
      expect(release).toBeTypeOf("function");
      await act(async () => { release(direct ? [macro] : facts()); });
    }
    expect(api.applyMacro).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("returns to the updated list when the action that closes is removed", async () => {
    const api = deskApi();
    const { dialog } = await press(api, { lang });
    const yes = await ready(dialog, confirm);
    api.listMacros.mockResolvedValue([{ ...CLOSE, actions: [NOTE] }]);
    await act(async () => { fireEvent.click(yes); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(closingMacroText(lang, "edited"));
    expect(screen.getByRole("button", { name: CLOSE.name })).toHaveAccessibleDescription(/Settled with the employer/);
    expect(api.applyMacro).not.toHaveBeenCalled();
    expect(selected()).toBe("c1,c2");
  });
});

describe("a macro whose answer was lost", () => {
  it("says so, keeps the selection and sends the same key again", async () => {
    const api = deskApi({ applyMacro: vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValue({ macroId: "m1", caseCount: 2, actionsApplied: 0, actionsSkipped: 4 }) });
    const { dialog } = await press(api);
    fireEvent.click(await ready(dialog));
    expect(await within(dialog).findByText(closingMacroText("en", "unconfirmed"))).toBeTruthy();
    expect(selected()).toBe("c1,c2");
    fireEvent.click(await ready(dialog));
    await screen.findByText("Close as settled: 0 actions applied, 4 already done.");
    const [first, second] = api.applyMacro.mock.calls;
    expect(second).toEqual(first);
  });

  it("does not send again once the macro was edited", async () => {
    const edited = { ...CLOSE, actions: [{ ...NOTE, body: "Withdrawn." }, RESOLVE] };
    const api = deskApi({ applyMacro: vi.fn().mockRejectedValue(new Error("network")) });
    const { dialog } = await press(api);
    fireEvent.click(await ready(dialog));
    await within(dialog).findByText(closingMacroText("en", "unconfirmed"));
    api.listMacros.mockResolvedValue([edited]);
    fireEvent.click(await ready(dialog));
    await within(dialog).findByText(closingMacroText("en", "changed"));
    fireEvent.click(await ready(dialog));
    expect(await within(dialog).findByText(closingMacroText("en", "unconfirmedEdited"))).toBeTruthy();
    expect(api.applyMacro).toHaveBeenCalledTimes(1);
  });

  it("shows the server's refusal in the question, and a failed reload as a reload", async () => {
    const denied = Object.assign(new Error("Apply case macro: denied"), { code: "42501" });
    const api = deskApi({ applyMacro: vi.fn().mockRejectedValueOnce(denied).mockResolvedValue({ macroId: "m1", caseCount: 2, actionsApplied: 4, actionsSkipped: 0 }) });
    const { dialog } = await press(api, { onDone: async () => { throw new Error("network"); } });
    fireEvent.click(await ready(dialog));
    expect(await within(dialog).findByText(words("en", "rpcError.notPermitted"))).toBeTruthy();
    fireEvent.click(await ready(dialog));
    expect(await screen.findByText(closingMacroText("en", "refresh"))).toBeTruthy();
    expect(screen.getByText("Close as settled: 4 actions applied, 0 already done.")).toBeTruthy();
  });
});

describe("the running deadlines of the selected issues", () => {
  const client = ({ cases, steps = [], flags = {}, stepError = null }) => {
    const calls = [];
    const query = (table, answer) => {
      const chain = { then: (resolve, reject) => Promise.resolve(answer).then(resolve, reject) };
      for (const name of ["select", "in", "order", "range"]) chain[name] = (...args) => { calls.push([table, name, ...args]); return chain; };
      return chain;
    };
    return {
      calls,
      from: (table) => query(table, table === "member_cases" ? { data: cases, error: null } : { data: stepError ? null : steps, error: stepError }),
      rpc: vi.fn(async (_name, { p_case_id }) => flags[p_case_id] ?? { data: { enabled: true, flags: [] }, error: null }),
    };
  };
  const CASES = [{ id: "c1", reference: "GR-1", status: "active", deadline: "2026-12-31", time_zone: "America/Chicago" }, { id: "c2", reference: "GR-2", status: "resolved", deadline: null, time_zone: null }];

  const step = { id: "s1", case_id: "c1", label: "Step 1", kind: "procedure", status: "active", due_at: "2099-12-30T18:00:00Z", time_zone: "America/Chicago" };
  const activeCases = CASES.map((row) => ({ ...row, status: "active", deadline: null }));

  describe.each(["en", "es"])("%s: step deadline integrity", (lang) => {
    it.each([
      ["opening", "missing issue", { case_id: undefined }],
      ["opening", "nonexistent day", { due_at: "2099-02-29T18:00:00Z" }],
      ["confirmation", "missing issue", { case_id: undefined }],
      ["confirmation", "nonexistent day", { due_at: "2099-02-29T18:00:00Z" }],
    ])("%s: blocks a step with a %s until a complete read and fresh confirmation", async (phase, _problem, invalid) => {
      const confirm = lang === "es" ? /Aplicar y cerrar 2 asuntos/ : /Run and close 2 issues/;
      const steps = [phase === "opening" ? { ...step, ...invalid } : step];
      const db = client({ cases: activeCases, steps });
      const api = deskApi({ loadCaseClosingFacts: vi.fn((ids) => loadCaseClosingFacts(db, ids)) });
      const { dialog } = await press(api, { lang });
      if (phase === "confirmation") {
        const yes = await ready(dialog, confirm);
        steps[0] = { ...step, ...invalid };
        await act(async () => { fireEvent.click(yes); });
      }
      await waitFor(() => expect(dialog).not.toHaveTextContent(closingMacroText(lang, "checking")));
      expect(within(dialog).queryByRole("alert")?.textContent).toBe(closingMacroReason(lang, "deadlines"));
      expect(dialog.querySelector(".dialog-primary")).toBeDisabled();
      expect(dialog.querySelector(".closing-macro__cases")).toBeNull();
      expect(selected()).toBe("c1,c2");
      expect(api.applyMacro).not.toHaveBeenCalled();

      steps[0] = { ...step, case_id: "c2", due_at: "2099-12-31T18:00:00.123456+00:00", status: "extended" };
      fireEvent.click(within(dialog).getByRole("button", { name: closingMacroText(lang, "again") }));
      const fresh = await ready(dialog, confirm);
      const restored = dialog.querySelector(".closing-macro__cases");
      expect(restored).toHaveTextContent("GR-2");
      expect(restored).toHaveTextContent(lang === "es" ? "31 dic 2099" : "Dec 31, 2099");
      expect(api.applyMacro).not.toHaveBeenCalled();
      fireEvent.click(fresh);
      await waitFor(() => expect(selected()).toBe(""));
      expect(api.loadCaseClosingFacts).toHaveBeenCalledTimes(phase === "opening" ? 3 : 4);
      expect(api.applyMacro).toHaveBeenCalledExactlyOnceWith("m1", ["c1", "c2"], expect.any(String));
    });
  });

  it.each([
    { case_id: "unselected" }, { id: null }, { id: " " }, { status: "met" }, { status: "unknown" },
    { due_at: "2099-12-30" }, { due_at: "2099-12-30T18:00:00" }, { due_at: "2099-12-30T24:00:00Z" },
  ])("rejects a malformed step alongside a valid one: %j", async (invalid) => {
    const steps = [step, { ...step, id: "s2", case_id: "c2", ...invalid }];
    await expect(loadCaseClosingFacts(client({ cases: activeCases, steps }), ["c1", "c2"])).rejects.toThrow("unreadable deadline");
  });

  it("reads the case's date, every open step deadline and the filing dates of its open flags", async () => {
    const db = client({
      cases: CASES,
      steps: [{ id: "s1", case_id: "c1", label: "Step 1", kind: "procedure", due_at: "2026-12-30T05:59:59Z", status: "missed", time_zone: "America/Chicago" }],
      flags: { c1: { data: { enabled: true, flags: [{ id: "f1", status: "open", ulpDeadline: "2027-05-01", safetyDeadline: "2027-01-10", safetyRoute: "osha_11c", safetyAgency: "osha_11c", toldOn: "2026-12-11" }, { id: "f2", status: "dismissed", ulpDeadline: "2027-06-01" }] }, error: null },
        c2: { data: { enabled: false, flags: [{ id: "f3", status: "open", ulpDeadline: null }] }, error: null } },
    });
    const [first, second] = await loadCaseClosingFacts(db, ["c1", "c2"]);
    expect(first.deadlines.map(({ id, dueAt, missed, timeZone }) => [id, dueAt, missed, timeZone])).toEqual([
      ["s1", "2026-12-30T05:59:59Z", true, "America/Chicago"], ["case:c1", "2026-12-31", false, "America/Chicago"],
      ["safety:f1", "2027-01-10", false, "America/Chicago"], ["filing:f1", "2027-05-01", false, "America/Chicago"]]);
    expect(second).toEqual({ id: "c2", reference: "GR-2", status: "resolved", deadlines: [] });
    expect(db.calls).toContainEqual(["casework_deadlines", "in", "status", ["active", "extended", "missed"]]);
  });

  it("refuses instead of answering with a short list", async () => {
    const refusal = { data: null, error: { code: "P0002", message: "case not found" } };
    await expect(loadCaseClosingFacts(client({ cases: [CASES[0]] }), ["c1", "c2"])).rejects.toMatchObject({ code: "P0002" });
    await expect(loadCaseClosingFacts(client({ cases: CASES, flags: { c2: refusal } }), ["c1", "c2"])).rejects.toMatchObject({ code: "P0002" });
    await expect(loadCaseClosingFacts(client({ cases: CASES, stepError: { code: "57014", message: "timeout" } }), ["c1", "c2"])).rejects.toMatchObject({ code: "57014" });
    await expect(loadCaseClosingFacts(client({ cases: CASES, steps: [{ id: "s1", case_id: "c1", due_at: null, status: "active" }] }), ["c1", "c2"])).rejects.toThrow("unreadable deadline");
  });

  it.each(["en", "es"])("%s: an incomplete filing check blocks confirmation until Check again succeeds", async (lang) => {
    const flags = { c1: { data: reply({ ...running, safetyDeadline: "bad" }) } };
    const db = client({ cases: CASES, flags });
    const api = deskApi({ loadCaseClosingFacts: (ids) => loadCaseClosingFacts(db, ids) });
    const { dialog } = await press(api, { lang });
    await within(dialog).findByText(closingMacroReason(lang, "deadlines"));
    expect(dialog.querySelector(".dialog-primary")).toBeDisabled();
    flags.c1.data = reply(running);
    fireEvent.click(within(dialog).getByRole("button", { name: closingMacroText(lang, "again") }));
    await ready(dialog, lang === "es" ? /Aplicar y cerrar/ : /Run and close/);
    expect(dialog).toHaveTextContent("2028");
    expect(api.applyMacro).not.toHaveBeenCalled();
  });


  const running = { id: "f", status: "confirmed", ulpDeadline: "2028-02-29", safetyDeadline: null, timeZone: "Pacific/Auckland" };
  const reply = (flag) => ({ enabled: true, flags: [flag] });

  it.each([null, {}, { enabled: true }, { enabled: false }, { enabled: 1, flags: [] }, reply(null),
    reply({ ...running, status: "unknown" }), reply({ ...running, ulpDeadline: "2027-02-29" }),
    reply({ ...running, safetyDeadline: undefined }), reply({ ...running, safetyDeadline: "2028-04-31" }),
    reply({ ...running, safetyDeadline: "" }), reply({ ...running, ulpDeadline: null }),
  ])("rejects an incomplete or invalid filing response: %j", async (data) => {
    await expect(loadCaseClosingFacts(client({ cases: CASES, flags: { c1: { data } } }), ["c1"])).rejects.toThrow();
  });

  it("keeps a running flag's own clock and rejects a missing step page or a bad case day", async () => {
    const db = client({ cases: CASES, flags: { c1: { data: reply(running) } } });
    const [row] = await loadCaseClosingFacts(db, ["c1"]);
    expect(row.deadlines.find((item) => item.id === "filing:f").timeZone).toBe("Pacific/Auckland");
    await expect(loadCaseClosingFacts(client({ cases: CASES, steps: null }), ["c1"])).rejects.toThrow();
    await expect(loadCaseClosingFacts(client({ cases: [{ ...CASES[0], deadline: "2027-02-29" }] }), ["c1"])).rejects.toThrow();
  });

  it("stays a read for a shared demo persona", () => {
    expect(DESK_PRACTICE_READS.has("loadCaseClosingFacts")).toBe(true);
    expect(DESK_PRACTICE_READS.has("applyMacro")).toBe(false);
  });
});

it("asks on the grievance coordinator's own desk, through the desk's readers", async () => {
  const cases = ROWS.slice(0, 2).map((row) => ({ ...row, memberName: "Fictional member", openStepDeadlines: [] }));
  const api = { ...deskApi(), bulkUpdateCases: vi.fn(), loadDesk: vi.fn(async () => ({ cases, kpis: {} })) };
  render(<LanguageProvider lang="en"><CoordinatorView api={api} accessActor={{ mfaSatisfied: true }} data={{ member: { id: "me", organizationId: "org", chapterId: "chapter" } }} /></LanguageProvider>);
  fireEvent.click(await screen.findByRole("checkbox", { name: "Select all shown" }));
  fireEvent.click(await screen.findByRole("button", { name: "Macros" }));
  fireEvent.click(await screen.findByRole("button", { name: "Close as settled" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(await ready(dialog));
  await waitFor(() => expect(api.applyMacro).toHaveBeenCalledTimes(1));
  expect([...api.loadCaseClosingFacts.mock.calls[0][0]].sort()).toEqual(["c1", "c2"]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
